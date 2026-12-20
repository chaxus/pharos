# 2026-12-20 · CI 自动发布 npm 包（顺序、幂等与 OIDC 演进）

Status: implemented

> 相关：[可发布包门禁](./2026-08-18-publishable-packages.md)、[CI 自动部署中转](./2026-11-11-ci-deploy-relay.md)。

## 决策

新增 `.github/workflows/publish-npm.yml`，在推送 `v*` 标签（或手动 `workflow_dispatch`）时自动把三个可发布包按依赖顺序发到 npm：

1. **严格顺序**：`@alixex/agents-protocol` → `@alixex/agents-fleet` → `@alixex/agents-cli`。CLI 通过 `workspace:*` 依赖前两者，必须使用 `pnpm publish` 自动改写为具体版本号并应用 `publishConfig.exports`。
2. **幂等可重试**：每个包发布前先执行 `npm view "${NAME}@${VER}" version`，已存在则跳过，避免中途网络抖动后重试触发 `EPUBLISHCONFLICT`。
3. **版本对齐与预发布分流**：`v*` 标签触发时强制校验三个包的 `package.json` 版本与标签一致；版本号含 `-`（如 `-beta.0`）自动走 `--tag next`，稳定版走默认 `latest`。
4. **作业隔离与环境门禁**：拆分为 `verify`（`permissions: contents: read`，不接触任何凭证）与 `publish`（`needs: verify`、绑定 GitHub `environment: npm`、`id-token: write`）两个 job，确保测试代码与发布凭证物理隔离，并允许在 npm Trusted Publisher 中绑定 `environment: npm`。
5. **OIDC 无冲突认证与溯源**：`setup-node` 刻意不传 `registry-url`，发布步骤绝不导出空的 `NODE_AUTH_TOKEN`；仅当 `NPM_TOKEN` 非空时通过 `mktemp` + `NPM_CONFIG_USERCONFIG` 临时注入令牌，OIDC 模式下完全干净地交给 `npm >= 11.5.1` 完成原生 OIDC 握手与 `--provenance` 溯源签名。未配置时 fork 自动跳过保绿，与 `deploy.yml` 一致。

## 被否决的方案

| 方案                                                       | 否决理由                                                                                                                               |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **用 `npm publish -ws` 替代 `pnpm publish`**               | `npm` 不会改写 `workspace:*` 协议依赖，也不会应用 pnpm 的 `publishConfig.exports` 覆盖，发出去的 CLI 包无法安装。                      |
| **一开始只配 OIDC Trusted Publishing，不支持 `NPM_TOKEN`** | npm 仅允许为「已存在的包」绑定 Trusted Publisher；三个包首次发布前无法在 npmjs.com 页面提前配置，必须先支持一次 token 发布再平滑切换。 |
| **在 `main` 每次提交自动发 npm**                           | 每次普通提交都改版本号噪声过大；与 `release-clients.yml` 共享 `v*` 标签触发，保证 GitHub Release 与 npm 版本严格一一对应。             |

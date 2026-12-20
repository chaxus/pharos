# 2026-12-20 · CI 自动发布 npm 包（顺序、幂等与 OIDC 演进）

Status: implemented

> 相关：[可发布包门禁](./2026-08-18-publishable-packages.md)、[CI 自动部署中转](./2026-11-11-ci-deploy-relay.md)。

## 决策

新增 `.github/workflows/publish-npm.yml`，在推送 `v*` 标签（或手动 `workflow_dispatch`）时自动把三个可发布包按依赖顺序发到 npm：

1. **严格顺序**：`@alixex/agents-protocol` → `@alixex/agents-fleet` → `@alixex/agents-cli`。CLI 通过 `workspace:*` 依赖前两者，必须使用 `pnpm publish` 自动改写为具体版本号并应用 `publishConfig.exports`。
2. **幂等可重试**：每个包发布前先执行 `npm view "${NAME}@${VER}" version`，已存在则跳过，避免中途网络抖动后重试触发 `EPUBLISHCONFLICT`。
3. **版本对齐与预发布分流**：`v*` 标签触发时强制校验三个包的 `package.json` 版本与标签一致；版本号含 `-`（如 `-beta.0`）自动走 `--tag next`，稳定版走默认 `latest`。
4. **认证与溯源**：开启 `id-token: write` 与 `--provenance`；首期通过 `NPM_TOKEN`（Granular Access Token）发布，首次建包后可在 npmjs.com 开启 Trusted Publishing 并配置 `NPM_TRUSTED_PUBLISHING=true` 移除长期密钥。未配置时 fork 自动跳过保绿，与 `deploy.yml` 一致。

## 被否决的方案

| 方案                                                       | 否决理由                                                                                                                               |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **用 `npm publish -ws` 替代 `pnpm publish`**               | `npm` 不会改写 `workspace:*` 协议依赖，也不会应用 pnpm 的 `publishConfig.exports` 覆盖，发出去的 CLI 包无法安装。                      |
| **一开始只配 OIDC Trusted Publishing，不支持 `NPM_TOKEN`** | npm 仅允许为「已存在的包」绑定 Trusted Publisher；三个包首次发布前无法在 npmjs.com 页面提前配置，必须先支持一次 token 发布再平滑切换。 |
| **在 `main` 每次提交自动发 npm**                           | 每次普通提交都改版本号噪声过大；与 `release-clients.yml` 共享 `v*` 标签触发，保证 GitHub Release 与 npm 版本严格一一对应。             |

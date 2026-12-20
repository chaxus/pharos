# 2026-12-20 · CI 单包发布 npm（内联内部包、权限隔离与 OIDC）

Status: implemented

> 相关：[可发布包门禁](./2026-08-18-publishable-packages.md)、[CI 自动部署中转](./2026-11-11-ci-deploy-relay.md)。

## 决策

对外**只发布一个 npm 包 `@alixex/agents-cli`（bin: `pharos`）**，`packages/protocol` 与 `packages/fleet` 保持为内部私有工作区包（`"private": true`）：

1. **零打包器内联构建**：`apps/cli/scripts/build.mjs` 使用现有 `tsc` 编译 `protocol`、`fleet` 与 `cli`，将前两者复制到 `apps/cli/dist/_vendor/` 并改写 `dist/**/*.js` 中的裸导入路径；`apps/cli/package.json` 将 `protocol` / `fleet` 放在 `devDependencies`，开发/测试零改动，发布产物完全自包含且不引入额外 bundler 依赖。
2. **作业隔离与环境门禁**：`.github/workflows/publish-npm.yml` 拆分为 `verify`（仅 `contents: read`，零密钥，校验 `v*` 标签与 `apps/cli/package.json` 版本一致并跑 `pnpm typecheck && pnpm test`）与 `publish`（`needs: verify`、绑定 GitHub `environment: npm`、`id-token: write`）。
3. **OIDC 无冲突认证与溯源**：`setup-node` 刻意不传 `registry-url`，发布步骤绝不导出空的 `NODE_AUTH_TOKEN`；仅当 `NPM_TOKEN` 非空时通过 `mktemp` + `NPM_CONFIG_USERCONFIG` 临时注入令牌，OIDC 模式下完全干净地交给 `npm >= 11.5.1` 完成原生 OIDC 握手与 `--provenance` 溯源签名。只需在 npmjs.com 绑定 1 个包的 Trusted Publisher。
4. **幂等可重试与预发布分流**：发布前先 `npm view "${NAME}@${VER}" version`，已存在则跳过；含 `-` 的预发布版本自动打 `--tag next`。未配置凭证时 fork 自动跳过保绿，与 `deploy.yml` 一致。

## 被否决的方案

| 方案                                                         | 否决理由                                                                                                                                                                      |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **同时公开发布 3 个 npm 包（`protocol` + `fleet` + `cli`）** | 没有外部第三方单独消费 `protocol` / `fleet`；多维护 2 个公开包只会增加版本同步、顺序发布与 3 次 OIDC Trusted Publisher 配置成本。                                             |
| **引入 esbuild / tsdown 把 CLI 打成单文件**                  | `cli.ts` / `daemon.ts` / `fleet/home.ts` 依赖 `import.meta.url` 的目录层级，且 `protocol` / `fleet` 均为零依赖纯 TS；`tsc` + `_vendor` 改写零新依赖且 100% 保留原有目录约定。 |
| **一开始只配 OIDC Trusted Publishing，不支持 `NPM_TOKEN`**   | npm 仅允许为「已存在的包」绑定 Trusted Publisher；首次发布前必须先支持一次 token 发布再平滑切换。                                                                             |

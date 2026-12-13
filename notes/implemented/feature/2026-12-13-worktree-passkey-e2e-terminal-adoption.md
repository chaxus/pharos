# Worktree 闭环、WebAuthn Passkey、主控制面可选 E2E 与本地终端接管

Status: implemented
Date: 2026-12-13

## 背景

在完成 Pharos 6 端客户端、多账号分片与仓外 Git Worktree 创建后，仍有 4 个高频日常短板：

1. 隔离分支创建后，提 PR、合并与清理仍需回到电脑终端；
2. 30 天 Cookie 过期后缺乏硬件级无密码登录（Face ID / Touch ID Passkey）；
3. 主控制面会话事件在自托管 Durable Object 中默认明文存储；
4. 无法远程查看和接管电脑上已经手动打开的 `herdr` / `tmux` 终端会话。

## 方案

1. **Worktree 一键闭环（`packages/protocol` + `apps/cli/src/worktree.ts` + `WorktreeBar.tsx`）**：
   - 新增 `worktree.info` / `worktree.pr` / `worktree.merge` / `worktree.clean` 四个 `dev.req` 查询；
   - 严格校验 `cwd` 位于 `~/.config/agents/worktrees/` 且当前分支为 `pharos/*`，拒绝误操作主仓库；
   - 客户端 `SessionView` 顶部在检测到 worktree 会话时展示状态栏与带二次确认的 `Open PR / Merge / Clean` 按钮。
2. **WebAuthn Passkey 免密登录（`apps/relay-cf/src/passkeys.ts` + `passkey-store.ts` + `directory.ts`）**：
   - 在现有 `Directory` DO 中增加 `passkeys` 与 `passkey_challenges` 表；
   - 使用原生 Web Crypto（ES256 / P-256，零第三方依赖）完成 `clientDataJSON`、`rpIdHash`、`UP` 标志、防重放计数器与 ECDSA 签名验证，提供 `/api/passkey/register/*`、`/api/passkey/login/*` 与 `/api/passkeys` 接口。
3. **主控制面可选端到端加密（`packages/protocol/src/e2e.ts` + CLI `e2eKey` + `app-store.ts`）**：
   - 使用 Web Crypto AES-256-GCM 封装 `sealSessionEvent` / `openSessionEvent`（`{ kind: 'e2e', v: 1, iv, ct, ts }`）与 `sealPrompt` / `openPrompt`（`e2e:v1:<iv>:<ct>`）；
   - 开启后仅在设备端和客户端本地加解密，Relay DO SQLite 只保存密文，未开启时零开销兼容。
4. **本地终端接管（`apps/cli/src/terminal-adopt.ts` + `LocalTerminalsSection.tsx`）**：
   - 新增 `term.list` / `term.capture` / `term.send` 三个 `dev.req` 查询，自动探测本机 `herdr` 与 `tmux` 活跃 pane，未安装时静默返回空列表；
   - 在客户端 `ScreenPanel` 顶部展示可扫描、可看回显、可发命令的本地终端面板。

## 考虑过但否决的方案

- **引入重量级 `@simplewebauthn/server` 依赖**：会显著增大 Cloudflare Worker 体积（当前仅 ~30 KiB gzip）且引入 CBOR 解析负担；采用 WebAuthn Level 2/3 标准 `getPublicKey()` 导出的 SPKI 公钥 + 原生 Web Crypto ES256 验签，零依赖且更易审计。
- **强制全量开启 E2E 加密**：会导致无法在锁屏 Web Push 推送里展示审批命令详情，也不利于零配置开箱体验，因此做成可选共享口令开关。
- **直接放开任意目录执行 `git merge` / `git worktree remove`**：存在误删主仓库风险，必须在设备端硬限定在 `worktrees/` 目录下且分支前缀为 `pharos/`。

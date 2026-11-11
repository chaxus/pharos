# 2026-11-11 · 运行时继续 Node / pnpm，不以 Bun 为主栈

Status: implemented

> 对照：noop 用 Bun；本仓库被问「是否也改成 Bun，性能会不会更好」。  
> 相关：[noop 混合架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)、[可发布包](./2026-08-18-publishable-packages.md)、[第一天事后](../../postmortem/2026-08-02-first-day-in-production.md)。

## 结论

**不把 agents 主栈换成 Bun。** 继续：根 `engines.node`、`packageManager: pnpm`、CLI `engines.node >= 23`、中继测在 workerd。

瓶颈不在 JS 运行时：会话时间几乎全在模型往返与工具子进程；CLI 只是薄宿主。换 Bun 省下的启动/事件循环开销，相对一次 Claude/Codex 回合可以忽略。

## 分层看

| 部件                        | 实际跑在哪                                        | Bun 有没有用                                                      |
| --------------------------- | ------------------------------------------------- | ----------------------------------------------------------------- |
| `apps/relay-cf`             | Cloudflare **workerd**                            | 无关；不是 Node 也不是 Bun                                        |
| 中继单测                    | `@cloudflare/vitest-pool-workers`（真实 workerd） | 仍要 Node 工具链起 pool                                           |
| `apps/cli`                  | 本机 Node（Agent SDK / ACP 子进程）               | SDK 可用 `executable: 'bun'` 起 **Claude 子进程**，宿主不必是 Bun |
| 发布的 `@alixex/agents-cli` | `engines.node`、`prepack`→`dist/`                 | 换 Bun 等于改发行契约与 launchd 里写死的 node 路径                |

## 被否决的方案

| 方案                                      | 否决理由                                                                                                                           |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **整仓 `bun` 作 packageManager + 运行时** | 与 noop 并仓同构风险：双工具链；workerd 测试与 wrangler 生态仍绑 Node；发布包与 launchd 绝对 node 路径要整段重做，收益对产品不可测 |
| **CLI 强制 Bun、中继留 Node**             | 两套 `engines` / CI / 文档；「远程=本机」已经够绕，再加「本机还必须装 Bun」抬高安装成本——与「设备只装一个命令」冲突                |
| **用性能当迁移理由**                      | 未测到 CLI 热路径被 Node 拖死；先测再换。模型与 `canUseTool` 往返才是墙                                                            |

## 允许的窄口（不是迁移）

- 本机已装 Bun 时，**开发者**可自行 `bun run` 试跑 checkout；**不以 Bun 为 CI / 发布 / `agents install` 的真相。**
- Agent SDK 若将来要开 fast mode，可在 **单次 `query()`** 上传 `executable: 'bun'`（子进程运行时），与宿主仍是 Node 不矛盾——需单独实测与笔记，本篇不启用。

noop 用 Bun 是它的产品选择；agents 抄的是决策卡 / 门禁 / CLI **命令面**，不是运行时。

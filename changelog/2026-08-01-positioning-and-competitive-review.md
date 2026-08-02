# 2026-08-01 · 定位复盘与竞品调研

> **这一篇记录的是判断过程，不是结论。** 结论会随信息更新而变（本篇内部就变了三次），
> 但"我们是怎么判断的、错在哪"能防止重复踩坑。
>
> 调研时间：2026-08。竞品数据会过期，引用前先重新核。

## 0. 为什么写这篇

代码侧 OIDC 返工刚落地（见 2026-08-01-oidc-rework），盘点时被问了一句"这个项目的定位是什么"。
顺着往下聊，四小时内定位收窄了四次，最后发现**整个品类在 2026 年已经成型，有 5+ 个竞品**。

如果当时没停下来聊、直接按原计划动手写 Rust CLI，这四小时会变成几个月。
**这篇文档的核心价值就是这个对比。**

## 1. 定位的四次收窄

| # | 定位 | 触发它的问题 | 结果 |
|---|---|---|---|
| 1 | 开源远程终端（README 现状） | "这个项目的定位是什么" | ❌ 泛化，市场拥挤，被 Tailscale/VS Code Tunnel/ttyd 全覆盖 |
| 2 | AI agent 手机遥控台 | 发现 `package.json` 的 description 还留着最初意图："从手机远程语音驱动电脑上的 AI agent 执行任务" | ⚠️ 方向对，但…… |
| 3 | ——（竞品调研）—— | "是不是有现成的工具了" | ❌ 发现整个品类已成型 |
| 4 | **多机 × 多项目 × 多 agent 的轻量状态看板** | "确实想要一个网页能一眼看到三台机器的状态" | ⏳ 待两周实际使用验证 |

**第 2 步那个发现值得记一笔**：`package.json` 里那句最初的 description，比后来写进 README 的定位**锐利得多**。
项目在演化中把自己的定位磨钝了，而磨钝的过程没人察觉——因为每一步单看都合理。

> 教训：**原始意图会被实现过程稀释。** 定期回头读一遍自己最早写下的那句话。

## 2. 竞品格局（2026-08 实测）

### 2.1 品类已经有名字：AI coding agent 管理台 / control plane

**闭源商业阵营**

| 产品 | 形态 | 关键点 |
|---|---|---|
| AgentsRoom | Electron 桌面 + iOS/Android + E2EE relay | 免费，支持 Claude Code/Codex/Kimi Code/Aider/OpenCode；**主应用闭源**（GitHub 组织只有 3 个配套仓库）；有 Live Preview Tunnel |
| Omnara | 手机/网页/Apple Watch | YC S25 |
| Nimbalyst | 原生 iPhone app | Crystal（2026-02 停止维护）的闭源付费继任者 |

**开源自托管阵营**

| 项目 | Stars | 许可 | 栈 | 支持 Kimi |
|---|---|---|---|---|
| [Multica](https://github.com/multica-ai/multica) | 43.1k | Apache 2.0（附商业条款） | TS + Go + **Postgres 17 + pgvector** + Docker | ✅ |
| [amux](https://github.com/mixpeek/amux) | 323 | MIT **+ Commons Clause** | 单 Python 文件 + tmux | ❌ |
| Claude Squad | — | 开源 | Go TUI，tmux + git worktree | — |
| Claude Code Agentrooms | — | 开源 | @mentions 路由 | — |

⚠️ **Commons Clause 不是 OSI 认可的开源许可证**（限制商业使用）。挑"开源友好"的方案时这条要看。

### 2.2 记忆层已经被 MCP 标准化了

想过"知识和记忆跨 agent 共享"，搜完发现这层**不该自己做**：

- **Mori (森)** — lifecycle hooks 零侵入采集，支持 Claude Code/Cursor/Codex/Antigravity
- **Agentage Memory** — 跨厂商记忆层，remote MCP server，存成你自己拥有的 markdown
- **Memorix** — 跨 agent MCP 记忆层
- **mem0** — 记忆基建，有年度评测报告
- **Cloudflare Agent Memory** — 2026-04 私有 beta（说明已从实验特性变成生产基建）

行业做法收敛得很清楚：**记忆层 = 独立服务 + MCP 暴露 + 分层覆盖（个人 > 团队 > 组织）**。

> 这和 2026-08-01-deployment-and-idp 里"不自己做 IdP、接标准 OIDC"是**同一个判断**：
> 中心化的信任/数据层，自己写等于给所有应用背一个共用风险点，而标准已经有了。
> **认出"这是同一类问题"比记住结论更重要。**

### 2.3 这个领域的分层

```
执行层    claude code / codex / kimi code       ← 别人的，半年换一茬，绝不绑定
记忆层    Mori / Memorix / mem0（MCP）          ← 已标准化，接就行
管理层    AgentsRoom / Omnara / Multica / amux  ← 拥挤，且有免费开源的
接入层    怎么从手机连到无头设备                  ← tether 原本在这儿
```

## 3. 被推翻的三个"差异化点"

聊的过程中我们提出过三个差异化方向，**全都在搜索后碎了**。记下来是因为犯错的模式比错误本身有价值：

| 提出的差异化 | 怎么碎的 |
|---|---|
| 多 agent 总览 / 等待检测 / 推送通知 | AgentsRoom 已有（状态色标 active/done/**waiting**/error + push） |
| 开源可审计 + 自托管（AgentsRoom 闭源） | Multica 43k stars 开源自托管，Apache 2.0 |
| 无头（不用 Electron）+ 纯 web 不装 app | amux 是无头 Python 服务器 + PWA，两条全堵 |

**共同模式：每一条都是从代码和场景"推演"出来的，没有一条经过外部验证。**
推演能产出假设，但假设的保质期是零——尤其在一个半年换一茬的领域里。

## 4. 六条教训

**① 状态表要区分"决策做完"和"代码写完"。**
2026-08-01-deployment-and-idp 定了 OIDC 方案，`deployment-progress.md` 就把相关行标成推进中，但代码一行没动、网页身份完全没实现。
状态表比实际乐观了整整一个版本。（已在 2026-08-01-oidc-rework §1 记过，这里再钉一次。）

**② 推演不可靠，搜索便宜。**
四小时的对话 + 五次搜索，避免了几个月的错误投入。
**在动手做一个"我觉得没人做过"的东西之前，先花一小时搜。**

**③ 先用竞品，再造轮子。**
真实的产品洞察只能从用竞品的挫败感里来，不能从推演里来。
现在能说出的"tether 该做什么"，全是推演；真去用两周 Multica/amux 之后能说出的，才是依据。

**④ 认出"同一类问题"。**
"不自己做 IdP" 和 "不自己做记忆层" 是同一个判断。
遇到新问题时先问：**这是不是我以前解决过的那类问题？**

**⑤ 原始意图会被稀释。**
`package.json` 那句 description 比后来的 README 锐利。定期回读最早写下的东西。

**⑥ 竞品的"感觉重"要标成假设。**
本次讨论中判断 Multica/amux "太重"是**基于描述，不是实测**。
amux 是 `brew install` 一条命令 + 单个 Python 文件。**这条结论未经验证，引用时注意。**

## 5. 遗漏盘查（讨论结束时补的）

写这篇之前做了一次遗漏检查，找到五条，其中两条可能改变下一步：

**① 可能有零开发的方案没试** ⚠️
让三台机器的 hook 全推到**同一个 ntfy topic** —— 那个通知列表本身就是跨设备的 agent 状态流。
缺的只是"按机器/项目分组的汇总视图"，但 80% 信息已经在了。
**应该先试一周，再决定那 20% 值不值得写代码。**

**② 状态上报的技术前提没验证** → ✅ **已验证，见 §7**
结论：前提成立，且比设想的简单。但"通用机制"这个说法**被证伪**——Codex/Gemini 没有 hook。

**③ OIDC 在自用场景下是过度工程**
自用（三台自己的 mac mini）时：**Tailscale 内网 + 预共享密钥就够，不需要 IdP**。
`deployment-progress.md` 的阶段 3-5（Dex、GitHub OAuth、橙云、防火墙）**在自用路线下可整个跳过**。
代码留着无害（`TETHER_DEV_USER` 绕过即可），但部署清单能砍掉一大半。
OIDC 只在**公开发布给别人用**时才必要。

**④ tether 从来没端到端跑通过** → ✅ **已跑通（2026-08-01），并当场抓到一个 bug**

完整链路验证：浏览器输入 `echo TETHER_E2E_OK` → 中转 → agent → ttyd → tmux 真的执行并回显。
设备上下线、`/me`、`/devices` 自助、vite 代理、xterm 渲染、双向 I/O、resize 全通。

**代价是抓到一个真实 bug**：`pty.open` 与 `pty.resize` 的跨进程竞态，导致首屏排版永远错乱
（细节和两条通用结论见 [2026-08-01-lessons · 异步竞态](./2026-08-01-lessons.md)）。已修复并验证。

> 这个 bug **23 项单测全绿也抓不到**——它是跨进程时序问题，只有真串起来跑才现形。
> **遗漏 ④ 这一条本身就证明了自己的价值。**

**⑤ 结论可能受对话影响**
"确实想要状态看板"这个结论，出现在连续几轮"这个方向没必要"之后。
**存在被说服着往回走的可能。** 必须用两周真实使用验证，不能只靠一次对话确认。

## 6. 当前结论（有效期：两周）

**定位**：多机 × 多项目 × 多 agent 的**轻量**状态看板。
一眼看到所有机器上所有 agent 的状态，点进去能接管。仅此而已。

**明确不做**（守住"轻"这个唯一立足点）：

- ❌ kanban / 任务分派 → Multica 的地盘，打不过
- ❌ 记忆层 → 已被 MCP 标准化，接现成的
- ❌ agent 之间互相通信
- ❌ 任何 GUI / 图形界面 → 一旦往这走就是在远程桌面的主场上打
- ❌ 绑定任何具体 agent 工具 → 执行层半年换一茬

**验证顺序**（先便宜的）：

1. 先跑通现有 tether 一次（遗漏 ④）
2. 试一周"三台机器 hook → 同一个 ntfy topic"（遗漏 ①，零开发）
3. ~~验证 hook 能否拿到会话归属~~ ✅ **已完成，见 §7**
4. 前两步通过了，再写状态看板——**在现有 TS agent 上做，不要先做 Rust 重写**
5. 看板确认有用之后，才轮到 Rust CLI + agent 合并（那是为公开发布做的）

> **第 4 步的顺序是刻意的。** Rust 重写是为了降低别人的安装门槛，
> 但首要问题是"这看板对我自己有没有用"。先重写，风险是写完发现看板不是要的东西。

## 7. 状态检测的技术调研（2026-08）

带着"不要重复造轮子"去查的，结论：**检测层已经有 4+ 个成熟实现，一个都别自己写；
真正没人做的是"跨机器汇聚 + 手机访问"。**

### 7.1 Claude Code hooks：前提成立，且比设想的简单

原设想是"hook 里 `tmux display-message` 拿会话名，curl 上报"。实际不需要那么绕：

- **hook 的 JSON 输入自带 `session_id` 和 `cwd`** —— `cwd` 直接就是项目归属，
  不用靠 tmux 会话名推断。
- **有 `type: "http"` 的 hook**，直接配 `http://127.0.0.1:<port>`，
  **不用写任何脚本**，Claude Code 自己 POST 过来。
- hooks 确实继承父进程环境（`$TMUX`/`$TERM` 都在），但按上面两条根本用不上。
- `Notification` hook 带 `notification_type`，其中 **`permission_prompt`**（等你批准）和
  **`idle_prompt`**（闲着）正好就是要的状态。
- 支持 `"async": true`，上报不阻塞 agent。
- 事件比预想丰富得多：`SessionStart`/`SessionEnd`/`Stop`/`StopFailure`/`Notification`/
  `PermissionRequest`/`PermissionDenied`/`SubagentStart`/`SubagentStop`/
  `TaskCreated`/`TaskCompleted`/`PreCompact`/`PostCompact`…… 状态机想做多细都行。

> 一句话：**Claude Code 侧的状态上报是官方文档化的、稳定的、零脚本的。**

### 7.2 "通用机制"被证伪 ⚠️

之前说"让 agent 自己上报状态是通用机制，不是针对 Claude Code 的特判"——**这个说法错了**。

**Codex 和 Gemini CLI 都没有公开的 hook 机制。** marmonitor 是靠**逆向它们的内部数据格式**来检测的：

- Codex：`cwd + 进程启动时间` 匹配 SQLite 索引
- Gemini：项目目录解析 + 文件 mtime
- 它自己的 README 写明这些格式 **"undocumented, and subject to change"**

所以真实情况是**双轨，且两轨稳定性不同**：

| 轨道 | 适用 | 稳定性 |
|---|---|---|
| HTTP hook 主动上报 | 仅 Claude Code | ✅ 官方文档化 |
| 外部观测（进程 + session 文件 + tmux pane 文本） | 所有工具 | ⚠️ 逆向未公开格式，会随工具更新而坏 |

### 7.3 现成的检测实现（别重写）

| 工具 | 语言/许可/★ | 怎么检测 | 覆盖 |
|---|---|---|---|
| [recon](https://github.com/gavraz/recon) | **Rust** / MIT / 261 | `tmux capture-pane` 读 TUI 状态栏文本：<br>`esc to interrupt`=工作中、`Esc to cancel`=等批准、`(0 tokens)`=新建、其余=空闲<br>+ `~/.claude/sessions/{PID}.json` 映射 PID→session | Claude Code |
| [marmonitor](https://github.com/mjjo16/marmonitor) | TS / MIT / 27 | 零侵入：进程检查 + session 文件解析 + 陈旧绑定校正 | **Claude / Codex / Gemini** |
| claude-dashboard | — | k9s 风格 TUI，跨 tmux/终端标签/进程树统一检测 | Claude Code |
| c9watch | — | 扫 OS 进程，跨 Zed/VS Code/iTerm2/Ghostty/tmux | Claude Code |
| tmux-claude / claude-tmux-status | — | tmux 状态栏，显示工作/空闲、上下文用量、token | Claude Code |

**关键情报**：`~/.claude/sessions/{PID}.json` 把 Claude Code 进程 PID 映射到 session id
——这是把"某个 tmux pane"和"某个 Claude 会话"关联起来的钥匙，recon 和 marmonitor 都用它。

**recon 是 Rust + MIT**，tether 的中转和未来 CLI 也是 Rust → 检测逻辑可直接借鉴。

### 7.4 这次调研对方案的三点修正

**① 检测层不要自己写。** Claude Code 走 HTTP hook（稳），其他工具借鉴 marmonitor/recon 的外部观测（脆）。

**② 范围可以再砍一刀：先只做 Claude Code。**
既然只有它有官方 hook、其他都是逆向，那第一版**只支持 Claude Code**，用最稳的那条轨道验证价值。
多 agent 支持等看板确认有用了再加——那部分注定要持续维护（格式会变）。

**③ tether 的缝被确认且收窄了。**
上面所有工具——recon、marmonitor、claude-dashboard、c9watch、tmux-claude——**全部是本地的**
（TUI、tmux 状态栏、桌面 app），**没有一个支持跨机器或手机访问**。

> **所以 tether 唯一该做的是：汇聚 + 远程。**
> 检测复用现成的，汇聚（多机 → 一处）和远程（手机能看能接管）才是没人做的部分。
> 这也是它和 §2 那些管理台的区别——它们做的是"一台机器上的多 agent"，
> tether 做"多台机器上的多 agent"。

## 8. 已经沉淀的东西（不依附于这个项目活不活）

即使定位最终不成立，以下是带得走的：

- Rust 写的 OIDC 资源服务器（RS256 + JWKS 缓存 + 算法混淆防护 + 显式 leeway）
- WS 双向路由 + 会话隔离，含"拿到别人 sid 也注入不进去"这类边界的实现
- 23 项回归测试，以及"改鉴权前先有测试"的纪律——`jsonwebtoken` 默认 60 秒 leeway 就是被测试抓出来的
- **本篇记录的判断方法**：先搜再做、先用再造、区分决策与实现、把假设标成假设

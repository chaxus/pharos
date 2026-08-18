# 2026-08-17 · 接第二个 harness（ACP）与审批接管输入区

Status: implemented

> 前置阅读：[2026-08-03 — 多 agent 与 provider](./2026-08-03-multi-agent-and-providers.md)（harness 与 provider 的分界，本篇沿用）。

## 问题

两件被混在一起的事：

1. **「支持 DeepSeek」在这个仓库里有两种含义**，2026-08-03 已经分过一次：作为 **model provider** 早就能用（`ds-flash` / `ds-pro` 两个 profile，跑在内置的 Claude host 上）；作为 **harness**（dsh 自己）则一直只有协议里那个 `AgentKind = 'claude'` 的扩展位，没有实现。
2. **手机上的审批会被自己的信息流冲走**。审批卡插在消息流里，agent 继续说话就把它顶上去，人要往回滚去找一个正在阻塞一切的问题。而输入区是整个页面唯一不滚动的区域。

## 决策

### 1. 通用 ACP 适配器，而不是 dsh 适配器

设备端新增 `apps/cli/src/acp.ts`：把任何**说 ACP 的 harness** 当子进程驱动，dsh 只是配置文件里的第一个条目。启动命令、参数、环境变量全部写在设备的 `~/.config/agents/config.json`，线上只走名字和标签——跟 provider profile 完全同一条边界。

公开形状跟 `SessionHost` 一模一样（`enqueue` / `decide` / `stop`），所以派活之后设备再也不用按 harness 分支。

### 2. 能力（capabilities）是对浏览器的承诺

`HarnessSummary.capabilities` 六个布尔值随 `cli.hello` 上报。默认**只承诺审批**，其余全 false：声称一个 harness 没有的能力，结果是网页渲染一个空面板，而读者会把空面板理解成"agent 卡住了"——比不显示更糟。

dsh 的 ACP 服务端明确只发 `agent_message_chunk`，所以它的默认值就是对的；而 ACP **协议本身**带 `agent_thought_chunk` / `tool_call` / `plan`，别的 ACP agent（gemini-cli、claude-code-acp）发了就能直接用——这是选通用适配器而非 dsh 专用适配器的实际收益。

### 3. 两个新事件，两个 harness 都有数据源

协议加 `thinking` 和 `plan`。ACP 侧来自 `agent_thought_chunk` 和 `plan`；Claude 侧来自 SDK 的 thinking block 和 `TodoWrite` 工具调用（工具行保留——它发生过；计划快照并行发出——这是现在的状态）。`plan` 是**整份快照而非增量**：两个来源本来就发全量，中途加入或历史被裁剪的读者也能落到正确状态。

### 4. 审批接管输入区

待审批时整个输入区换成琥珀色面板：为什么要权限、完整命令（换行不截断——凭前四十个字符批准不叫批准）、一次性允许/拒绝。信息流里只留一条已决记录做审计，**不再留第二份可操作的卡片**——同一个问题两个地方能答，人一定会去找滚走的那个。

### 5. 三个 dock 叠在输入区上方

统计（token / 缓存命中，harness 不报用量时整条隐藏——空统计条读作"零花费"，那是个错的数字而不是缺的数字）、计划条（折叠成 `2 已完成 · 1 进行中`）、排队消息。三者都由 feed **推导**而非另存：feed 在重连后会整份重放，第二份副本正是那个会卡住不更新的东西。

## 被否决的方案

**走 dsh 的 TypeScript SDK（JSON-RPC stdio）而不是 ACP。** 事件流完整得多（工具活动、子 agent、会话树），而且能命名会话因而能 resume——正好补上 ACP 缺的两块。否决理由是它 README 里的一句话：*client→server notifications and server→client requests are **unimplemented**... for future approval flows*。**没有审批**。而 2026-08-03 定的界是「adapter 必须支持交互式审批，否则等于把 agents 唯一的差异化功能对这个 harness 关掉」——这条界当时否决了 `codex exec`，同样的理由否决它。

**写一个 dsh 插件（Cordis）。** 能力最全，是 dsh 设计上的扩展路径，审批 / 工具事件 / resume 都能拿到。否决理由：dsh 是 `0.1.0-rc.5`，首页大写警告会破坏兼容；写插件意味着长期跟一个明说要变的插件图，正是 2026-08-01 否决自建适配层时说的「维护跑步机」。ACP 是它对外的自动化面，最可能保持稳定的那一层。

**只做 dsh 专用适配器。** 代码会更短（不用管我们不发的那些 update 类型）。否决理由：同样的工作量下通用 ACP 客户端多覆盖一整类 harness，而且**把我们和 dsh 的版本节奏解耦**——启动命令在用户的配置文件里，dsh 改了组合方式是改一行配置，不是发一个版本。

**审批卡留在信息流里，只是加个"跳到待审批"的按钮。** 改动小得多。否决理由：那是给一个不该存在的问题加导航。输入区本来就不滚动，把问题放在那里就没有"找回来"这件事了。

**让设备自动探测 harness 能力（发过一次 tool_call 就把 toolActivity 置 true）。** 免去手写配置。否决理由：能力会因此在会话中途翻转，面板会突然出现——而且第一次派活永远是错的那次。声明式配置的代价是写一行，收益是它不会变。

**ACP 会话在设备重启后假装能续。** 用户体验上更平滑。否决理由：ACP 只能新建会话，装作能续就是让上文默默消失，而 agent 会像失忆一样重新开始——这类"看起来正常的错"最贵。现在它明说：*started a fresh one, earlier messages are history, not context*。

## 后果

- 派活时多一个 harness 选择（只有一个 harness 时不显示——单选项的选择器不是选择）。
- 每个 ACP 会话独占一个子进程，30 分钟空闲后回收；因为本来就不能 resume，回收的代价等于重启的代价，且下一条消息会说明。
- 关系数据库多两列（`sessions.harness`、`devices.harnesses`），走既有的 ADD COLUMN 补丁路径。
- 实现过程中测试抓到两个真 bug，都已修并各自钉了回归：**停止落在 harness 启动窗口内时取消会丢**（子进程还没起来，cancel 从没发出去，那一轮永远挂着）；**启动失败时 stderr 被丢掉**，用户看到的是 `ACP connection closed` 而不是 `boom: bad cordis.yml`。
- 仍然没做的：ACP 的 `usage_update` 没有映射（这个协议版本里的形状不值得猜），所以 dsh 会话在 token 统计页上是空的；网页没有 DOM 测试环境，审批接管只有推导层有单测，渲染层没有。

# 2026-11-09 · 架构择优：agents 控制面 + noop 自治团队层

Status: implemented

> 对照：[chaxus/noop](https://github.com/chaxus/noop)（上游 [huacnlee/noop](https://github.com/huacnlee/noop)）与本仓库。  
> 问的是「哪个更好、采用最好的架构」，不是「喜欢哪边的口号就整仓替换」。  
> 相关：[2026-08-02 转向](./2026-08-02-pivot-to-cloudflare.md)、[2026-08-09 通信](./2026-08-09-communication-transport.md)、[第一天事后](../../postmortem/2026-08-02-first-day-in-production.md)、[nsh 提案](../../proposed/architecture/2026-11-06-nsh-mac-remote-agent.md)。

## 0. 结论（先读这段）

**没有整体赢家。按层拆开后，最优架构是混合体：**

| 层         | 采用                        | 一句话                                                                                                          |
| ---------- | --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 实时控制面 | **agents**                  | 出站 WSS + DO 扇出 + 类型化协议；适合会话流与中途审批                                                           |
| 执行与权限 | **agents**                  | Agent SDK / ACP；`canUseTool`；远程 = 本机；禁止 `permissionMode` / `allowedTools` 覆盖                         |
| 产品大脑   | **noop**                    | 任务拆解、角色、routines、决策卡、分级自治、安静通知、medic                                                     |
| 团队持久态 | **noop 语义 + agents 承载** | Markdown 工作台（tasks/decisions/memory）镜像进 DO；认领用 DO 租约，不以文件同步替代实时总线                    |
| 客户端壳   | **并行**                    | 现有 web 控制台 + [nsh](../../proposed/architecture/2026-11-06-nsh-mac-remote-agent.md)；消息架构要能承载决策卡 |
| 运维纪律   | **noop**                    | CF Free `TARGET` / shed、安装自愈、Web Push（agents 已落地）                                                    |

**否决**：用 noop 整仓替换 agents；用 agents 继续只做「会话看板」而丢掉自治团队。

成功标准：**给一句目标 → 团队拆解并行 → 只在要你拍板时推短选项卡 → 越用越少问你**；同时任意时刻仍能点进底层 session，看到本机 harness 的真实工具流与审批。

---

## 1. 同维度对比

### 1.1 产品意图

|              | agents（现状）                    | noop                             |
| ------------ | --------------------------------- | -------------------------------- |
| 一句话       | 看见、遥控、批准本机 coding agent | 一支在你机器上替你干活的 AI 团队 |
| 人的默认姿势 | 在回路里                          | 尽量不在回路里                   |
| 差异化       | 轻量控制面、「远程=本机」         | 分级自治 + 决策卡 + 安静         |

noop 的端态产品更强：看板已经拥挤（见 [定位复盘](../../implemented/process/2026-08-01-positioning-and-competitive-review.md)），「替你干活且越来越少问你」才是锐利切口。agents 的控制面是到达该端态的正确地基，不是终点。

### 1.2 实时传输与状态

|        | agents                                   | noop                                                                     |
| ------ | ---------------------------------------- | ------------------------------------------------------------------------ |
| 主通道 | WebSocket ↔ DO Hibernation               | HTTPS 文件同步 + inbox 长轮询 / stream                                   |
| 擅长   | 逐条消息、工具流、中途 `canUseTool` 停住 | 任务/记忆的最终一致镜像、CAS 抢任务                                      |
| 风险   | 手机不在前台时缺叫醒（Push 已规划未做）  | 用文件同步扛实时对话，免费额度要靠 `budget.ts` 死守；审批不是 SDK 回调级 |

**判定：实时层选 agents。** 文件 CAS 是优秀的*团队文档*同步，不是优秀的*会话总线*。中途批准必须停在设备进程里的回调上——这是 agents 付过学费的形状。

### 1.3 执行与安全

|            | agents                                               | noop                                                    |
| ---------- | ---------------------------------------------------- | ------------------------------------------------------- |
| 驱动       | Agent SDK `query()` / ACP stdio                      | headless `claude` / `codex` + 末尾 JSON 结果块          |
| 权限       | 本机配置 + `canUseTool` 转发手机                     | 常 `bypassPermissions`，再用 `--disallowedTools` 硬门禁 |
| 多 harness | 协议层一等公民                                       | 主要绑 Claude Code / Codex CLI 旗标                     |
| 已证伪陷阱 | `settingSources` / `permissionMode` / `allowedTools` | （noop 的 bypass 路径正踩在我们删过两次的坑上）         |

**判定：执行与权限选 agents。** noop 的 hard gates 列表（merge / force-push / publish…）值得**作为额外禁止列表**移植；不得改成「项目替用户决定 permissionMode」。

Fleet 批量任务可以采用「结构化结果 JSON」约定（noop `runner.ts` 的 `done | needs_decision | delegated | waiting`）——那是*任务协议*，叠在 session 之上，不取代 session。

### 1.4 自治与安静

|         | agents                | noop                                              |
| ------- | --------------------- | ------------------------------------------------- |
| 决策 UX | 工具审批卡（命令级）  | 业务决策卡（选项 + 推荐 + 一句话后果）            |
| 自治    | 无；30 分钟未答当拒绝 | onboarding → assisted → autonomous + shadow judge |
| 失败    | 用户看见错误/卡住     | medic 自修；只把结果和决策推给人                  |
| 多机    | 会话挂哪台就在哪台    | primary + workers 认领；guest 低信任机            |

**判定：产品大脑选 noop。** 命令级审批仍保留（安全底线）；业务决策卡是手机场景的主交互。

### 1.5 安装、账号、客户端

noop 胜在：一条 `curl | bash`、`--primary` 自动部署 Worker、email OTP、Web Push、多端 app。  
agents 胜在：本仓库已跑通的配对/共享密钥、多租户 DO 分片、与 ranui/nsh 控制台同一协议。

**判定：鉴权可渐进**（先共享密钥/配对，后 OTP）；**Push 与预算门禁按 noop 纪律补进 agents relay**；客户端不二选一。

### 1.6 工程现实

- agents：本仓库资产、测试与事后记录都在这里；协议与权限路径有回归义务。
- noop：2026-11 起步、Bun 栈、自有 Worker 形状与我们的 `hub.ts`/`storage.ts` 分家；整仓并入等于双真相。

**判定：在 agents 仓库里长出 fleet 层，移植 noop 的语义与纯逻辑，不 vendor 整仓。**

---

## 2. 选定架构

```
  nsh / web console
       │  WSS（会话 + 审批 + 决策卡）
       │  HTTPS（可选：OTP、Push、媒体）
       ▼
  agents relay  (Worker + DO)     ← 控制面真相：连接、扇出、租约、索引、预算
       ▲
       │  outbound only
       │
  device CLI (Node)
       ├─ session host          ← agents：SDK / ACP，canUseTool，远程=本机
       ├─ fleet daemon          ← noop：routines / judge / claim / medic
       └─ ~/.agents/fleet/      ← Markdown 工作台（templates/fleet 种子）
              sync ──► DO 镜像（CAS/租约）；不是实时通道
```

### 不变式（写进实现检查单）

1. 中继不代持模型密钥；配置真相在本机。
2. 永不传入 `permissionMode` / `allowedTools` / 空 `settingSources`。
3. Hard gates 只做**额外**禁止；可关；批准后仅本 run 放开。
4. 权威 transcript 在本机；fleet 镜像不是第二份会话日志。
5. 实时事件走 WSS；文件镜像只承载任务/决策/记忆。
6. CF Free：稳态低于额度的固定比例（noop 的 TARGET 纪律），超限 shed。

### 分期

| 刀        | 交付                                                                                                                     | 采用来源                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| 0         | `packages/fleet`（npm `@alixex/agents-fleet`）纯逻辑 + `templates/fleet` + 本篇                                          | noop 语义 / agents 仓库形状 |
| 1         | protocol `choice.*`（避开已有的 permission `decision`）；控制台决策卡；CLI `askChoice`；不可逆 Bash 经 gate 升级为选择卡 | 两边                        |
| 2         | primary daemon：routines、medic、分级自动答、goal、P-xxxx、shadow/judge（启发式 + 可选 command）、decide 桥              | noop                        |
| 3         | Web Push 加密投递 + 通知内答题；DO task lease；budget/`TARGET` shed（事件不 shed）                                       | agents 承载 + noop/magpie   |
| 4（完成） | guest、MCP↔brain、lease→自动派活、install/systemd/VAPID、magpie history consent、judge.sdk 可选、手机 models/Push 审批   | noop                        |

### 第 1 刀已落地的契约

- 线协议：`ChoiceRequest`、`SessionEvent.choice` / `choiceAnswer`、`choice.answer` / `choice.ignore`（web ↔ relay ↔ CLI）。
- `SessionSummary.pendingChoice`；看板「需要你」覆盖工具审批与决策卡。
- CLI：`SessionHost.askChoice`；`isGatedBash` 命中时发选择卡（A 本会话解锁 / B 拒绝），仍只走 `canUseTool`，不传 `permissionMode` / `allowedTools`。
- 控制台：选择卡占 composer（与审批同槽；审批优先）。
- 看板顶部 **Needs you** 收件箱：跨设备聚合 `status === 'waiting'`，区分决策 / 批准；**可内联答题**（推荐选项高亮），也可点进会话——noop「有事才找你」的第一层表面，尚未到 Push。
- 新任务：仅一个 `projects` 时自动锁目录并聚焦 prompt，少一次点选。
- 控制台 UX（2026-11-11）：首页问候 + 产品契约 + 新目标 CTA；Ignore=「你来定」；composer 裸 `A`/`1`；安静信息流；设置里通知种类 × 免打扰 + 自治说明；浏览器 Notification + Web Push。见 [noop UX 控制台](../../implemented/feature/2026-11-11-noop-ux-console.md)。

### 权限 / 门禁：对齐 noop、不抄 bypass

noop 的安静来自两层叠在一起：

1. **日常工具**：Claude 侧 `permission_mode = bypassPermissions`，普通读写/测试不再弹。
2. **硬门禁**：同一进程仍挂 `--disallowedTools`（`src/gates.ts`）。列表分成 **APPROVABLE**（merge / force-push / publish…）与 **ALWAYS**（`gh repo delete` / `gh secret` / `rm -rf /|~` + `[gates].extra`）。owner 在决策卡上点同意后，follow-up 带 `gate_override`，**只放开 APPROVABLE（及 REST 礼仪）这一跑**；ALWAYS 与 extra 永远不放。

agents **不**采用第 1 层的 bypass（本机 `~/.claude` 是唯一权限真相，见[第一天事后](../../postmortem/2026-08-02-first-day-in-production.md)）。对齐的是第 2 层：

- `packages/fleet` 的 `APPROVABLE_GATES` / `ALWAYS_GATES` / `claudeDisallowed(cfg, override)` 与 noop 同语义。
- CLI 在 `canUseTool` 里查 `isGatedBash(cmd, gates, gateOverride)`：ALWAYS/extra 直接硬拒；APPROVABLE 出选择卡，选 A 仅本 `SessionHost` 置 `gateOverride`。
- 「少打扰」靠决策分层 + 分级自治自动答**业务卡**，不是关掉本机权限系统。

### 第 2 刀已落地的部分

- `agents fleet-init` → `~/.config/agents/fleet/`（templates 种子 + `config.json` 运行时自治级别）。
- `agents run` 在已种子化时跑 routines tick + medic 自检；onboarding 下自生成 routine 只记 journal 提案，不擅自开 session。
- `maybeAutoAnswer`：assisted/autonomous 且 judge 开启时，业务选择卡跟推荐走；**门禁卡永不自动答**。
- 控制台「新目标」默认勾选 fleet goal；`task.new.goal` 经中继传到设备，用 dispatcher 提示词包一层。
- 已补（2026-11-11）：提案批、medic、decide 桥、Push 加密；judge（启发式 + 可选 command）、升级提案卡、DO lease、TARGET shed。见 [judge/lease/budget](../../implemented/feature/2026-11-11-noop-judge-lease-budget.md)。
- 已补（knife 4+）：guest、MCP↔brain、lease→自动派活、`install.sh` / systemd / VAPID。
- 已补（2026-11-28）：magpie history consent、judge.sdk 可选、手机 models 二级选择、Push Allow/Deny + 免打扰 prefs。见 [history consent / judge SDK](../../implemented/feature/2026-11-28-history-consent-judge-sdk.md)、[手机派活](../../implemented/feature/2026-11-28-phone-ops-models-push.md)。
- 仍缺（刻意）：Cursor ACP 宿主、nsh 像素远程桌面、Judge 默认开 SDK。

---

## 3. 被否决的方案

| 方案                                    | 否决理由                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------ |
| **整仓换成 noop**                       | 丢掉已验证的 WSS 会话总线、ACP、远程=本机与权限事后教训；双运行时（Bun）与双 Worker 真相。 |
| **只留 agents 会话看板**                | 品类拥挤；noop 证明「自治团队 + 安静决策」才是更锐的端态；用户要的是这个。                 |
| **以 noop 文件同步替换 WSS**            | 无法干净表达 mid-turn `canUseTool`；免费额度与延迟都不适合工具流。                         |
| **以 bypassPermissions 实现「少打扰」** | 与本仓库删过两次的覆盖路径同构；少打扰应来自决策分层与 gates，不是关掉本机权限系统。       |
| **等 nsh 远程桌面全部完成再做团队层**   | 决策卡与审批共享消息架构；越晚加越返工。控制面与像素面并行，本篇不改 nsh 一期范围。        |
| **git subtree 并入 noop 源码树**        | 短期看似快，协议/存储/客户端会分叉；最终仍要抽一层——直接抽到 `packages/fleet` 更便宜。     |

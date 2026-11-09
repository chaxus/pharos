# 2026-11-06 · nsh 多端 + macOS 被控：远程桌面与 DeepSeek Agent

Status: proposed

本文是会话共识的技术方案（形态 B）。**开放项已按 2026-11-06 后续讨论收口**；人工确认本篇后写实施计划再动主契约代码。

相关调研全文见 [`reports/远程桌面加Agent业界做法.md`](../../../reports/远程桌面加Agent业界做法.md)；过程笔记在 [`research_notes/远程桌面加Agent业界做法/`](../../../research_notes/远程桌面加Agent业界做法/)。客户端 UI 框架采用 [chaxus/nsh](https://github.com/chaxus/nsh)。DeepSeek harness 实现参考本机 checkout：`~/Desktop/deepseek-harness`（上游 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)）以及本仓库已落地的 ACP 路径（[`2026-08-17-acp-harnesses`](../../implemented/feature/2026-08-17-acp-harnesses-and-composer-takeover.md)）。

---

## 1. 目标与成功标准

### 1.1 用户目标（原话对齐）

在手机上操作自己的电脑，完成**开发任务的派发、观察、审批与必要时的整桌操控**。体验对标分层（**只作产品参照，不引入其运行时依赖**）：

| 参照               | 在本方案中的角色                                                               |
| ------------------ | ------------------------------------------------------------------------------ |
| **Herdr / Alma**   | 业界分层参照：本机跑 agent、手机聊天审批、远程屏幕逃生舱；**一期不依赖 Herdr** |
| **UU 远程**        | 像素远程桌面的能力上限参照（非一期对标画质）                                   |
| **本仓库现控制台** | **聊天 / 会话 / 审批交互与事件语义对齐**；壳换成 nsh                           |

产品形态锁定为会话结论 **B**：远程桌面 **+** Agent。

### 1.2 一期范围（已确认）

| 维度      | 决策                                                                                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 被控端 OS | **仅 macOS**（Apple silicon 优先）                                                                                                                                                                        |
| 客户端    | **nsh** → iOS / Android / 桌面 / Web；**聊天信息架构对齐现有 ranui 控制台**（列表、会话流、审批接管输入区），不是另发明一套                                                                               |
| 中继      | **Cloudflare Workers + Durable Objects**（Hibernation）；Mac **只出站**；部署方实测 CF 站点可访问 → **默认只做 CF**；`relayUrl` 可配置，自建中继列二期                                                    |
| 计费      | 控制面先 **Workers Free**；需要余量再 Paid                                                                                                                                                                |
| Agent     | **一期只支持 DeepSeek harness（dsh）**；路径 = **ACP stdio 子进程**（对齐现有 `apps/cli` 的 `acp.ts` / 配置里的 harness 条目）；**不接** Claude Agent SDK 主路径、**不接** 其他 harness、**不依赖 Herdr** |
| Host 语言 | **Rust** 常驻程序（launchd）                                                                                                                                                                              |
| 远程桌面  | Screen Recording + Accessibility；与控制面通道分离                                                                                                                                                        |

### 1.3 一期成功标准（可验收）

1. Mac 安装并启动 **Rust host**，出站连上自有 CF 中继，手机完成配对。
2. 手机 nsh 能看到该 Mac 上由 **dsh** 托管的会话与状态（至少 running / 待审批 / 结束类语义，对齐现协议事件）。
3. 手机可发消息、处理审批（效果对齐现控制台：审批占输入区；`decide` 回传到 dsh）。
4. 手机可打开远程屏幕：看桌面、触控当鼠标、软键盘输入（可用性优先于帧率）。
5. 中继默认 **E2E 密文转发**；配对码/QR 可轮换。
6. 同 Wi‑Fi 直连可二期；一期允许始终走中继，协议预留。
7. DO 使用 Hibernation；视频不按「长烧 Duration」的错误用法接入。

### 1.4 明确不做（一期）

- Windows / Linux 被控端。
- Herdr / tmux 式多 agent 复用器依赖。
- Claude / Codex / 其他 harness；Claude Agent SDK 内嵌主路径。
- 对标 UU 的 4K/高帧/真彩与自建全国媒体网。
- 中继代持模型或 API Key（Key 留在 Mac / dsh 配置）。
- 承诺无人值守且无录制指示灯（无 Apple persistent-content-capture 前）。
- 一期交付 Docker 自建中继（仅保留配置扩展点）。

---

## 2. 业界拆解（参照，非依赖）

```
┌─────────────────────────────────────────────────────────┐
│  nsh 客户端（聊天对齐现控制台 + 远程屏幕）                 │
└─────────────┬───────────────────────────┬───────────────┘
              │ 控制面                      │ 像素面
              ▼                             ▼
┌──────────────────────────┐   ┌──────────────────────────┐
│ CF Worker + DO（出站 WSS）│   │ 媒体：隧道低帧或 WebRTC   │
└─────────────┬────────────┘   └─────────────┬────────────┘
              │                             │
              ▼                             ▼
┌─────────────────────────────────────────────────────────┐
│  Rust host（macOS）                                      │
│  ├─ ACP 客户端 → spawn DeepSeek harness（dsh）           │
│  └─ ScreenCaptureKit / CGEvent                           │
└─────────────────────────────────────────────────────────┘
```

Herdr / Alma / UU 的分层教训仍成立（agent 活在本机、手机附着、像素另通道），但 **runtime 选 dsh+ACP，不选 Herdr**。细节调研见报告，此处不重复。

---

## 3. 总体架构

### 3.1 逻辑组件

| 组件         | 技术                        | 职责                                                                                                  |
| ------------ | --------------------------- | ----------------------------------------------------------------------------------------------------- |
| **clients**  | nsh TSX                     | 配对、设备/会话列表、聊天流、审批 UI、远程屏幕；交互对齐现 `web/views/*`                              |
| **relay**    | CF Worker + DO              | 设备注册、路由、密文转发；演进现有 `apps/relay-cf`                                                    |
| **host**     | **Rust**（`apps/host-mac`） | 出站中继、配对、TCC 引导、屏幕/键鼠、**驱动 ACP→dsh**                                                 |
| **agent**    | DeepSeek Harness via ACP    | 本机子进程；凭证与 profile 在设备侧（参考 `deepseek-harness` 与 `~/.config/agents` harness 配置形态） |
| **protocol** | `packages/protocol`         | 控制面事件尽量复用/小步演进现有形状（session 事件、审批、`dev.req`）；媒体通道另版                    |

### 3.2 部署拓扑

```
  nsh (ios/android/desktop/web)
           │  WSS
           ▼
  Cloudflare Worker ──► Durable Object（Hibernation）
           ▲
           │  outbound WSS
  Rust host (launchd)
           │
           ├── ACP stdio ──► dsh（DeepSeek Harness）
           └── ScreenCaptureKit → encode → media path
```

### 3.3 仓库布局（已确认）

| 路径                | 职责                                                                           |
| ------------------- | ------------------------------------------------------------------------------ |
| `apps/host-mac`     | 新建：Rust 常驻宿主                                                            |
| `apps/client-nsh`   | 新建：nsh 多端客户端                                                           |
| `apps/relay-cf`     | 演进：中继 +（过渡期）旧 web 或改托管 nsh web 产物                             |
| `packages/protocol` | 演进：控制面兼容；媒体帧另议                                                   |
| `apps/cli`          | 过渡：现有 Node ACP/SDK 逻辑作行为参照与回归源；能力迁入 Rust host 后降级/删除 |

### 3.4 与「现聊天」对齐的含义

- **对齐**：会话列表、消息流（文本 / 工具 / 审批）、审批接管输入区、派活与停止、设备在线态——语义与现协议/现 UI 信息架构一致，减少产品重学。
- **不对齐**：渲染技术（ranui → nsh）；宿主进程（Node CLI → Rust）；一期 agent 种类（多 harness → **仅 dsh**）。
- 现有 `acp.ts` / `acp-translate.ts` 是 **行为与事件映射的规范来源**；Rust 侧实现同等契约（可短期用 Node ACP helper 子进程吊桥，对外只暴露一个 Rust host——实施计划里选吊桥或纯 Rust，不影响本规格产品面）。

---

## 4. DeepSeek / ACP 宿主（一期唯一 agent 路径）

### 4.1 为什么是 ACP→dsh

本仓库已决策（2026-08-17）：通用 ACP 适配器驱动 dsh；审批是 request/response，适合手机；启动命令与 env 留在设备配置，发布不钉死 dsh 版本。一期收窄为 **只配置/只测试 dsh**，删掉「多 harness 选择器」产品面。

参考：

- 本地：`/Users/…/Desktop/deepseek-harness`（开发与联调）
- 线上用户：`npx @deepseek-ai/dsh …` 或固定安装路径（写入 host 配置）
- 配置形态延续 `harnesses.dsh`（command / args / env / capabilities），wire 只传名字与标签

### 4.2 不做的

| 不做                        | 原因                                                   |
| --------------------------- | ------------------------------------------------------ |
| 依赖 Herdr                  | 用户明确不想依赖；一期单 harness 不需要多路 PTY 复用器 |
| Claude Agent SDK 主路径     | 一期只要 DeepSeek harness；SDK 与 dsh 是两条宿主       |
| dsh TypeScript SDK 作控制面 | 历史否决：审批未实现                                   |
| 写 Cordis 插件锁进 dsh      | 预览期破坏兼容，维护跑步机                             |

### 4.3 会话生命周期

沿用现约定：设备 **create 会话、不假装 resume**（除非日后 ACP `session/load` 明确落地并测试）；空闲回收子进程；下一轮说明新上下文。

### 4.4 Herdr 章节保留为业界知识？

Herdr 的「本机拥有进程、出站附着」思想仍指导中继与手机关系；**实现上不附着 `herdr.sock`**。更细的 Herdr 机制见调研报告，本规格不再展开为实施任务。

---

## 5. 手机 ↔ 电脑通信

### 5.1 控制面（已确认）

```
nsh ──WSS──► CF DO ◄──outbound WSS── Rust host
```

- 配对码 / QR；建议 routing token 哈希路由。
- 默认 E2E：`vnext.hello` 明文协商后，业务帧为 `vnext.sealed`（AES-256-GCM，HKDF 自 pairing token；echo 烟测可退回 `AGENTS_KEY`）。连接用 `room=<sha256(token)[:32]>`，原始 token 不上 WS query。`AGENTS_REQUIRE_E2E=1` 拒绝 `e2e:false` 对端。
- Hibernation 必开。
- 部署方 CF 站点可访问 → **不为一期做自建中继**；保留 `relayUrl`。
- Phase 0/1 会话帧（中继按 role 定向转发，不解释正文）：`session.ready` / `session.event`（device→client）、`session.enqueue` / `session.decide` / `session.stop`（client→device）。类型在 `packages/protocol/src/vnext.ts`；host 入口 `agents-host session-run`。

### 5.2 像素通道

| 阶段           | 策略                                                                            |
| -------------- | ------------------------------------------------------------------------------- |
| 一期 / Phase 2 | **已锁定 WebRTC**（控制面仍走 CF DO；像素不经 DO 明文长烧，以免打爆 Free）      |
| 二期           | P2P + TURN；输入 DataChannel                                                    |
| 不对标         | UU 真彩矩阵                                                                     |
| 否决           | 一期默认「整帧塞进 DO 隧道」——尖刺证明 ScreenCaptureKit 可行，但媒体路径不走 DO |

---

## 6. Rust Host (macOS)

### 6.1 职责边界

```
Rust host
  ├─ relay client（出站 WSS、重连、E2E）
  ├─ session broker（ACP→dsh：enqueue / decide / stop）
  ├─ screen（ScreenCaptureKit → VideoToolbox → media）
  ├─ input（Accessibility / CGEvent）
  └─ launchd / 日志 / Keychain 中的设备密钥
```

### 6.2 TCC

| 权限             | 用途 |
| ---------------- | ---- |
| Screen Recording | 捕获 |
| Accessibility    | 注入 |

缺录屏→黑屏；缺辅助功能→只能看不能控；引导文案诚实；bundle 签名一致。

### 6.3 launchd

绝对二进制路径；日志勿直写会块缓冲的文件而不 `tee`；禁止用会交互挂起的启动方式。

---

## 7. 客户端（nsh）

### 7.1 屏幕（对齐现控制台 + 远程屏幕）

1. 配对 / 设备
2. 会话列表（状态点：跑 / 待你 / 完）
3. 会话详情：聊天流（对齐现 feed 推导）
4. 审批：接管输入区（对齐 2026-08-17）
5. 远程屏幕（横屏；显式入口）
6. 设置：`relayUrl`、关于

一期 **无**「选 Claude / Codex / 其他 harness」；派活即 DeepSeek。

### 7.2 推送

自有 APNs/FCM；不复用第三方 App 证书。

### 7.3 旧 Web

过渡期 Worker 可托管旧页或改指 nsh web；中期 ranui 控制台维护/移除另笔记。

---

## 8. 中继与协议

- 演进 `apps/relay-cf`；鉴权、limiter、会话生命周期必测。
- 控制面优先兼容现有 session/approval 事件，避免 nsh 与旧页语义分裂过久。
- 媒体另通道/另帧类型。
- `dev.req` / `dev.res` 精神保留（问谁答谁）。

---

## 9. 分阶段交付

### Phase 0 — 尖刺

- Rust host ↔ CF DO Hibernation 回显。
- E2E 样例。
- ScreenCaptureKit 本机预览。
- ACP→dsh 最小回合（可先对齐现 `acp.ts` 行为）。

### Phase 1 — DeepSeek 控制面 + nsh 聊天

- 配对、列表、聊天、审批、停止。
- 仅 dsh。
- 旧 Web 只读或并行。

### Phase 2 — 远程屏幕 MVP

- 捕获、编码、选定媒体路径、键鼠、TCC 引导。

### Phase 3 — 硬化

- LAN 直连、WebRTC P2P、多设备、推送、用量。
- 可选：Docker 自建中继文档。

### Phase 4 — 清理

- 移除 Claude SDK 主路径与多余 harness 面。
- README 双语与 gates。

---

## 10. 迁移与兼容

| 资产                                             | 策略                                                                                                                          |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `apps/relay-cf`                                  | 演进；保 auth/limiter 测试纪律                                                                                                |
| `apps/cli` Claude SDK                            | deprecated → 删除（Phase 4）                                                                                                  |
| `apps/cli` ACP                                   | 行为规范；逻辑迁入 Rust host                                                                                                  |
| `packages/protocol`                              | 小步演进；媒体另版本                                                                                                          |
| `~/.config/agents`                               | 保留 url/key/name；harnesses 只保留 / 只文档化 dsh                                                                            |
| profiles 作 DeepSeek **provider** 喂 Claude host | 一期产品面不主推；与 **dsh harness** 区分仍见 [2026-08-03](../../implemented/feature/2026-08-03-multi-agent-and-providers.md) |

---

## 11. 测试策略

| 面           | 要求                                             |
| ------------ | ------------------------------------------------ |
| 鉴权 / 配对  | 必测                                             |
| 中继         | workerd；Hibernation 重连                        |
| Host / ACP   | 不依赖真实用户 home 密钥；dsh 可用假 ACP fixture |
| 审批超时否决 | 保留 30 分钟自动拒绝纪律                         |
| TCC          | 手动清单 + 错误码                                |
| nsh          | 至少 web + macos 冒烟                            |

---

## 12. 风险与缓解

| 风险                 | 缓解                                                     |
| -------------------- | -------------------------------------------------------- |
| dsh 预览期破坏兼容   | 启动命令在配置；锁测过的版本；参考本地 harness checkout  |
| Free DO 被视频打满   | 媒体分流；限帧；Hibernation                              |
| Rust 重写 ACP 周期长 | 允许短期 Node ACP helper 由 Rust 监管，产品只见一个 host |
| Sequoia 录屏摩擦     | 文案诚实                                                 |
| 范围膨胀             | 一期单 harness + 门禁 Phase                              |

---

## 13. 被否决的方案

| 方案                               | 否决理由                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------ |
| 仅形态 A（无远程桌面）             | 用户选 B                                                                 |
| 一期 Win/Linux 被控                | 拖慢 Mac                                                                 |
| 默认自建 VPS 中继                  | 部署方 CF 可用；运维成本高；二期可选                                     |
| 依赖 Herdr                         | 用户明确不想依赖                                                         |
| 一期多 harness / Claude SDK 主路径 | 用户只要 DeepSeek harness                                                |
| 聊天另起一套信息架构               | 用户要求对齐现控制台，仅换 nsh 壳                                        |
| Host 用 Node 长期                  | 用户指定 Rust 常驻                                                       |
| Agent 语义塞进 RDP 协议            | 分层已被 Alma/UU 反面教材证明                                            |
| PWA-only                           | 要原生多端；用 nsh                                                       |
| 一期像素走 DO 明文隧道             | 易打爆 Free Duration/带宽；ScreenCaptureKit 只证明捕获，不证明 DO 传视频 |

---

## 14. 已拍板项 / 仍留实施尖刺的项

### 已拍板

1. Agent：**仅 DeepSeek harness，ACP 路径**；聊天对齐现控制台。
2. **不依赖 Herdr**。
3. 中继：**默认 CF**；`relayUrl` 可配；自建二期。
4. Host：**Rust**；目录：`apps/host-mac`、`apps/client-nsh`、演进 `relay-cf` / `protocol`。
5. 客户端：**nsh**。

### 实施计划开头尖刺再锁

1. ~~远程屏幕一期：隧道低帧 vs WebRTC~~ → **锁定 WebRTC**（2026-11-06，ScreenCaptureKit spike 已过）。
2. ACP 在 Rust 内原生实现 vs **Rust 监管 Node ACP helper**（仍取后者；不影响对外架构）。

---

## 15. 下一步

1. ~~确认本篇~~（已确认）。
2. ~~实施计划~~ → [`docs/superpowers/plans/2026-11-06-nsh-mac-deepseek-phase0-1.md`](../../../docs/superpowers/plans/2026-11-06-nsh-mac-deepseek-phase0-1.md)。
3. **Phase 0 尖刺已齐**（Hibernation / pairing / ACP bridge / nsh enqueue·decide / screen-spike / WebRTC 锁定）。
4. **Phase 2 进行中**：`media.request` → ScreenCaptureKit 本地捕获 + `webrtc-rs` PeerConnection；SDP/ICE 走 sealed `media.signal`，像素经 DataChannel `screen` 的 JPEG（不进 DO）。下一步真视频轨（VP8/H264）。

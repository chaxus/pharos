# @alixex/tether-protocol — 线协议

[English](./README.md)

[tether](https://github.com/chaxus/tether) 的网页控制台 / 中转 / 设备 CLI 三方之间所有 WebSocket
消息的 TypeScript 类型定义，是这三者的**单一事实来源**。

零依赖、无需构建：`exports` 直接指向 TypeScript 源码，bundler 或 Node ≥ 23 拿来就能用。

```bash
npm i @alixex/tether-protocol@beta
```

```ts
import { CONTROL_VERSION, parseMessage, type CliToRelay, type SessionEvent } from '@alixex/tether-protocol';

const msg = parseMessage<CliToRelay>(raw); // JSON 坏了返回 null，不抛
if (msg?.t === 'sess.event') render(msg.event);
```

每一帧都是带 `t` 判别字段的 JSON 对象，所以对 `t` 做 `switch` 能穷尽收窄整个联合类型。
本包含两套协议：下面的**控制面**（当前栈在用）；以及为旧的 Rust 中转保留的 pty 协议。

## 控制面（当前）

```
浏览器  <--WSS-->  中转 (CF Worker + Durable Object)  <--WSS，出站-->  设备 CLI
```

pty 协议传的是终端字节流，这套传的是**结构化会话**：消息流、权限询问、派活、设备查询，
以及给 dev server 预览用的 HTTP 隧道。只被 TypeScript 消费——**没有 Rust 镜像**。

四个联合类型，按方向划分：

| 类型            | 方向        | 消息                                                                                       |
| --------------- | ----------- | ------------------------------------------------------------------------------------------ |
| `WebToRelayCtl` | 网页 → 中转 | `task.new` / `task.msg` / `task.stop` / `perm.decision` / `sess.load` / `dev.req` / `ping` |
| `RelayToWebCtl` | 中转 → 网页 | `snapshot` / `sess.event` / `sess.history` / `dev.res` / `error` / `pong`                  |
| `CliToRelay`    | 设备 → 中转 | `cli.hello` / `sess.event` / `http.res` / `dev.res` / `pong`                               |
| `RelayToCli`    | 中转 → 设备 | `task.new` / `task.msg` / `task.stop` / `perm.decision` / `http.req` / `dev.req` / `ping`  |

**`SessionEvent`** 既是实时扇出的单位，也是存储的单位——中转按序号追加，
后进来的页面因此能回放整个会话：

| `kind`       | 内容                                                     |
| ------------ | -------------------------------------------------------- |
| `user`       | 你发的一条 prompt                                        |
| `text`       | assistant 的输出                                         |
| `tool`       | 一次工具调用，`id` 就是 SDK 的 `tool_use_id`             |
| `toolResult` | 工具输出，已在设备侧截断，靠 `id` 配回对应的调用         |
| `permission` | 会话当前挂在上面的 `PermissionRequest`                   |
| `decision`   | 把它解挂的那次批准 / 拒绝                                |
| `status`     | `running` / `waiting` / `done` / `error` / `interrupted` |
| `usage`      | `UsageRecord[]`——本轮 token 消耗，每个模型一条           |
| `result`     | 本轮结束：成功与否、摘要、费用、耗时                     |

配套结构：`DeviceSummary`（一台设备及其 `SessionSummary[]`）、`PermissionRequest`
（`requestId` + 工具名 + 一行人话摘要）、`AgentKind`（目前只托管 `claude`——留这个字段是为了
将来接第二种后端时，存下来的和渲染出来的东西都不用改）。

**设备查询**（`DeviceRequest` / `DeviceResponse`）读的是设备上的原始数据，而不是中转存的那份。
中转那份是**故意有损**的：按会话裁剪事件数、截断过长的工具输出，因为 Durable Object 必须待在
1 MiB 帧以内。而 agent 自己在 `~/.claude/projects` 下的 transcript 是完整的、留着也不花钱，
所以导出（`log.index` / `log.read`，因为 transcript 动辄几 MB，按字节区间取）和 token 统计
（`usage.stats`，按天 × 模型分桶）都从设备取数，中转只负责转发。

id 由调用方生成：浏览器自己生成 `sessionId`，这样不用等一轮往返就能立刻打开会话页；
`reqId` 同理，让多个设备查询可以并发在途。

## pty 协议（遗留）

v1 的终端流协议，为旧的 Rust 中转（`apps/relay-rs`）和 xterm 网页保留，**不再演进**。

```
浏览器(web) <--WSS--> 中转 <--WSS，出站--> 设备 agent <--> 本地 ttyd
```

| 类型           | 方向         | 消息                                                                         |
| -------------- | ------------ | ---------------------------------------------------------------------------- |
| `WebToRelay`   | 网页 → 中转  | `web.hello` / `pty.open` / `pty.input` / `pty.resize` / `pty.close` / `ping` |
| `RelayToWeb`   | 中转 → 网页  | `web.ready` / `devices` / `pty.data` / `pty.exit` / `error` / `pong`         |
| `AgentToRelay` | agent → 中转 | `agent.hello` / `pty.data` / `pty.exit` / `pong`                             |
| `RelayToAgent` | 中转 → agent | `pty.open` / `pty.input` / `pty.resize` / `pty.close` / `ping`               |

`deviceId` 决定 `pty.open` 路由到哪个 agent；`sid` 标识一次终端会话，之后所有帧中转都按它双向转发。
任一侧发 `pty.close` 或 `pty.exit{sid,code}` 结束，中转随即清理该会话。

Rust 中转用 serde 镜像这些类型。这里有个坑：enum 上的
`#[serde(rename_all = "camelCase")]` 只改**变体名，不改字段名**——`deviceId` 这类 camelCase 字段
必须加 `#[serde(rename_all_fields = "camelCase")]`，否则 `agent.hello` 之类会反序列化失败。

## 版本

`CONTROL_VERSION` 和 `PROTOCOL_VERSION` 分别在各自协议的 hello 帧里发送，
这样版本不匹配在**连接时**就能发现，而不是跑到一半才出问题。

## 许可

MIT。属于 [tether](https://github.com/chaxus/tether) 项目。

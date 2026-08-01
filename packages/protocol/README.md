# @tether/protocol — 线协议

网页 / 中转 / 设备 agent 三方之间所有 WebSocket 消息的 **TypeScript 类型定义**，是全项目的**单一事实来源**。

- 每一帧是一个带 `t` 判别字段的 JSON 对象。
- 中转的 Rust 实现（`apps/relay-rs`）用 serde 结构体**镜像**本包；**改协议先改这里**，Rust 侧同步。

## 拓扑

```
浏览器(web) <--WSS--> 中转(relay) <--WSS(出站)--> 设备 agent <--> 本地 ttyd
```

## 消息方向

四个类型枚举，按方向划分：

| 类型           | 方向         | 主要消息                                                                     |
| -------------- | ------------ | ---------------------------------------------------------------------------- |
| `WebToRelay`   | 网页 → 中转  | `web.hello` / `pty.open` / `pty.input` / `pty.resize` / `pty.close` / `ping` |
| `RelayToWeb`   | 中转 → 网页  | `web.ready` / `devices` / `pty.data` / `pty.exit` / `error` / `pong`         |
| `AgentToRelay` | agent → 中转 | `agent.hello` / `pty.data` / `pty.exit` / `pong`                             |
| `RelayToAgent` | 中转 → agent | `pty.open` / `pty.input` / `pty.resize` / `pty.close` / `ping`               |

还导出 `DeviceInfo`（设备列表项）、`PROTOCOL_VERSION`、`parseMessage`（安全 JSON 解析）。

## 终端会话生命周期

```
web  ── pty.open{deviceId,sid,cols,rows} ─▶ relay ── pty.open{sid,cols,rows} ─▶ agent
web  ◀─ pty.data{sid,data} ── relay ◀─ pty.data{sid,data} ── agent   （输出流）
web  ── pty.input{sid,data} ─▶ relay ─▶ agent                         （输入流）
web  ── pty.resize{sid,cols,rows} ─▶ … 同上
关闭：任一侧 pty.close / pty.exit{sid,code}，中转清理该 sid 会话
```

- `deviceId`：设备标识，中转据此把 `pty.open` 路由到目标 agent。
- `sid`：一次终端会话标识，中转据此双向转发后续帧。

## 消费方

- 使用：`import { type WebToRelay, parseMessage } from '@tether/protocol'`。
- 无需构建，bundler 直接吃 TS 源码（`exports` 指向 `src/index.ts`）。

## 给中转 Rust 实现的注意

serde 镜像时：**enum 上的 `#[serde(rename_all = "camelCase")]` 只改变体名、不改字段名**；字段要 camelCase（如 `deviceId`）必须用 `#[serde(rename_all_fields = "camelCase")]`，否则 `agent.hello` 等反序列化失败。

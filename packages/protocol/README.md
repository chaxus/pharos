# @alixex/tether-protocol — the wire protocol

[简体中文](./README.zh-CN.md)

TypeScript definitions for every WebSocket message exchanged between the web console, the relay
and the device CLI of [tether](https://github.com/chaxus/tether) — the **single source of truth**
for all three.

Zero dependencies, no build step: `exports` points straight at the TypeScript source, so a
bundler or Node ≥ 23 consumes it as-is.

```bash
npm i @alixex/tether-protocol@beta
```

```ts
import { CONTROL_VERSION, parseMessage, type CliToRelay, type SessionEvent } from '@alixex/tether-protocol';

const msg = parseMessage<CliToRelay>(raw); // null instead of throwing on bad JSON
if (msg?.t === 'sess.event') render(msg.event);
```

Every frame is a JSON object with a `t` discriminant, so a `switch` on `t` narrows the union
exhaustively. The package ships two protocols: the **control plane** below, which the current
stack runs on, and a legacy pty protocol kept for the older Rust relay.

## Control plane (current)

```
browser  <--WSS-->  relay (CF Worker + Durable Object)  <--WSS, outbound-->  device CLI
```

Where the pty protocol carries a terminal byte stream, this one carries **structured sessions**:
a message stream, permission prompts, task dispatch, device queries and an HTTP tunnel for
dev-server previews. Consumed only from TypeScript — there is no Rust mirror.

Four unions, one per direction:

| Type            | Direction       | Messages                                                                                   |
| --------------- | --------------- | ------------------------------------------------------------------------------------------ |
| `WebToRelayCtl` | browser → relay | `task.new` / `task.msg` / `task.stop` / `perm.decision` / `sess.load` / `dev.req` / `ping` |
| `RelayToWebCtl` | relay → browser | `snapshot` / `sess.event` / `sess.history` / `dev.res` / `error` / `pong`                  |
| `CliToRelay`    | device → relay  | `cli.hello` / `sess.event` / `http.res` / `dev.res` / `pong`                               |
| `RelayToCli`    | relay → device  | `task.new` / `task.msg` / `task.stop` / `perm.decision` / `http.req` / `dev.req` / `ping`  |

**`SessionEvent`** is both the unit of live fan-out and the unit of storage — the relay appends
events by sequence number so a page that joins late can replay the whole session:

| `kind`       | Carries                                                          |
| ------------ | ---------------------------------------------------------------- |
| `user`       | a prompt you sent                                                |
| `text`       | assistant output                                                 |
| `tool`       | a tool call — `id` is the SDK's `tool_use_id`                    |
| `toolResult` | its output, already truncated on the device, paired back by `id` |
| `permission` | a `PermissionRequest` the session is now parked on               |
| `decision`   | the approve/reject that unparked it                              |
| `status`     | `running` / `waiting` / `done` / `error` / `interrupted`         |
| `usage`      | `UsageRecord[]` — token spend for the turn, one entry per model  |
| `result`     | end of turn: ok, summary, cost, duration                         |

Supporting shapes: `DeviceSummary` (a device plus its `SessionSummary[]`), `PermissionRequest`
(`requestId` + tool + a human-readable one-liner), `AgentKind` (only `claude` is hosted today —
the field exists so a second backend changes nothing that is stored or rendered).

**Device queries** (`DeviceRequest` / `DeviceResponse`) read what is on the device rather than
what the relay kept. The relay's copy is deliberately lossy — it trims to a per-session event
cap and truncates long tool output, because a Durable Object has to stay inside a 1 MiB frame.
The agent's own transcripts under `~/.claude/projects` are complete and free to keep, so exports
(`log.index` / `log.read`, byte-ranged because transcripts run to megabytes) and token stats
(`usage.stats`, bucketed by day × model) are sourced from the device and merely forwarded.

Ids are minted by the caller: the browser generates `sessionId` so it can open the session view
without waiting for a round trip, and `reqId` so several device queries can be in flight at once.

## pty protocol (legacy)

The v1 terminal-streaming protocol, kept for the older Rust relay (`apps/relay-rs`) and the
xterm web app. Not extended.

```
browser (web) <--WSS--> relay <--WSS, outbound--> device agent <--> local ttyd
```

| Type           | Direction     | Messages                                                                     |
| -------------- | ------------- | ---------------------------------------------------------------------------- |
| `WebToRelay`   | web → relay   | `web.hello` / `pty.open` / `pty.input` / `pty.resize` / `pty.close` / `ping` |
| `RelayToWeb`   | relay → web   | `web.ready` / `devices` / `pty.data` / `pty.exit` / `error` / `pong`         |
| `AgentToRelay` | agent → relay | `agent.hello` / `pty.data` / `pty.exit` / `pong`                             |
| `RelayToAgent` | relay → agent | `pty.open` / `pty.input` / `pty.resize` / `pty.close` / `ping`               |

`deviceId` routes `pty.open` to the target agent; `sid` identifies one terminal session, and the
relay forwards every later frame in both directions by it. Either side ends it with `pty.close`
or `pty.exit{sid,code}`, and the relay drops the session.

The Rust relay mirrors these types with serde. One trap when doing that:
`#[serde(rename_all = "camelCase")]` on an enum renames **variants, not fields** — camelCase
fields such as `deviceId` need `#[serde(rename_all_fields = "camelCase")]`, or `agent.hello` and
friends fail to deserialize.

## Versioning

`CONTROL_VERSION` and `PROTOCOL_VERSION` are sent in the hello frames of their respective
protocols so a mismatched peer is detected on connect rather than mid-session.

## License

MIT. Part of [tether](https://github.com/chaxus/tether).

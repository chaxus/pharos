# 2026-11-26 · VAPID · systemd · install medic（对齐 Noop 薄做法）

Status: implemented

> 前序：[一键安装 / open 派活 / TARGET](./2026-11-26-noop-usable-bootstrap.md)。

## 做了什么

| 面      | 落地                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| VAPID   | `install.sh` 读/写一次 `~/.config/agents/vapid.json`（0600），`wrangler secret put VAPID_*`；无独立 gen 包  |
| systemd | `daemon.ts`：`unitFor` + Linux `agents install`/`uninstall`；与 launchd 同绝对 node + `bin/agents.js` + tee |
| medic   | `install.sh` `trap on_fail ERR` → `claude -p`（无 `agents fix`）                                            |

## 仍缺（产品面，非本刀）

Guest, MCP↔brain, Cursor ACP, magpie consent.

## 被否决

| 方案                                         | 否决理由                                                  |
| -------------------------------------------- | --------------------------------------------------------- |
| 单独 `gen-vapid.mjs` / deploy `--with-vapid` | Noop 只在 deploy 路径里 `vapidKeys()`；多一层脚本没有收益 |
| 先做 `agents fix` 再挂 medic                 | 安装失败时有 Claude 即可；多做一个 CLI 命令不是本刀目标   |
| 本机同时装 Noop + agents 两套常驻            | 双舰队；见 bootstrap note                                 |

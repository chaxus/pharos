# @alixex/agents-cli — 设备端 CLI

[English](./README.md)

一台机器上**只需要装这一个东西**。它主动**拨出**连到你的
[agents](https://github.com/chaxus/agents) 中转；任务到达时，用 Claude Agent SDK 在本地托管会话：
消息实时流回网页控制台，需要授权的工具调用会挂起等你在手机上批准，不可逆 Bash 经
`@alixex/agents-fleet` 门禁升级为**决策卡**（选项 + 推荐），dev server 的预览隧道也走同一条连接。

不需要公网 IP，不用开端口，不用 VPN，不用任何隧道软件。

**前置条件：** Node ≥ 23（本包直接发布 TypeScript 源码，靠 Node 原生的类型擦除运行），
以及本机已装好并登录 `claude`。SDK 复用那份登录态——**不需要 API key**（已实测）。

## 安装

```bash
# 先试一下
npx @alixex/agents-cli

# 或者正式装上——想用常驻服务就必须这样装
npm i -g @alixex/agents-cli
agents
```

首次运行会问中转地址和访问密钥，存进 `~/.config/agents/config.json`，然后连上待命。

想让它一直在线（你人在外面时，机器得一直连着）：

```bash
agents install     # launchd 服务（macOS）：开机自启、崩溃重拉、
                   # 不依赖任何终端窗口。用 `agents uninstall` 卸掉。
```

日志：`~/Library/Logs/agents.log`。

**装服务前先全局安装。** 生成的 plist 指向 CLI 启动时所在的目录，而 `npx` 跑的那份在 npm 的缓存目录里，
可能被清理——那时服务会**悄无声息地**再也起不来。plist 还有两个用教训换来的细节：它写的是安装时那个
node 的**绝对路径**（绝不能用 `npx`——launchd 下 stdin 是 `/dev/null`，一遇到询问就永久卡死）；
输出经 `tee` 管道而不是 `StandardOutPath`（Node 对文件是块缓冲，直写会导致日志一直是空的）。

## 命令

```bash
agents            # 运行：连上中转等任务（默认）
agents status     # 这台机器当前是怎么配的；给脚本用加 --json
agents fleet-init # 从 templates/fleet 种子化 ~/.config/agents/fleet（可重复）
agents install    # 装后台服务
agents uninstall  # 卸掉
agents help       # 完整参考
agents version
```

退出码：`0` 成功 · `1` 运行失败 · `2` 用法错误或缺配置。
`agents status --json` 输出机器可读的快照（中转地址、每个值的来源、记住的会话、fleet 种子/
自治级别、服务状态），**绝不打印访问密钥**。

### Fleet 工作台（可选）

```bash
agents fleet-init
agents status          # fleet: onboarding (~/.config/agents/fleet)
```

种子化之后，`agents run`（或 launchd 服务）会在中转连接旁启动 routines/medic tick。
在 `~/.config/agents/fleet/config.json` 里提高自治级别：

```json
{ "autonomy": { "level": "assisted" }, "judge": { "enabled": true } }
```

`assisted` / `autonomous` 可对**业务**选择卡自动跟推荐。硬门禁卡（merge、force-push…）仍要人点；
`gh repo delete` / secrets / `rm -rf` 永不解锁。普通 Claude 询问仍跟本机 `~/.claude/settings.json`。
见根目录 [README 的 Fleet 节](../../README.zh-CN.md#fleet可选)。

### ACP harness（magpie 同款）

手机**每次派活都必须先选 agent**。内置名 `claude` 走本机 Claude Agent SDK。其它 agent 经
[ACP](https://agentclientprotocol.com) stdio 对接——与 magpie 相同的 adapter
（`@agentclientprotocol/codex-acp`、`claude-agent-acp`、`pi-acp`，以及 `opencode acp` /
`goose acp`）。把 [`templates/harnesses.example.json`](../../templates/harnesses.example.json)
合并进本文件的 `harnesses`；需要时全局安装对应 npm 包。凭据仍在各 agent 自己的目录
（`~/.claude`、`~/.codex`…）。

设环境变量 `AGENTS_URL` 和 `AGENTS_KEY` 可以免交互配置。当 stdin 不是终端时——服务、CI、
另一个 agent——这两个是必填的：CLI 会带着说明以退出码 2 退出，而不是傻等一个没人能给的回答。

## 配置 — `~/.config/agents/config.json`

```json
{
  "url": "https://agents.xxx.workers.dev",
  "key": "…",
  "name": "mac-mini",
  "projects": ["/Users/me/dev/proj-a", "/Users/me/dev/proj-b"]
}
```

- **`projects`**（可选，默认空）：从手机派活时给你选的目录列表。不填就手动输路径。这些路径会随
  `cli.hello` 上报给中转并存下来，而它们通常包含你的用户名——要不要暴露是你的决定，所以默认什么都不填。
- 保持连接：见上面的 `install`。它会自动重连；在同一台设备上再起一个实例会顶掉前一个。

整个配置文件就这些。这里**没有**权限、工具、模型、memory 的任何设置——这正是重点。

## 权限、memory 以及其他一切

配置只有**一份**，而且不是这一份。从手机派的活就是这台机器上的一次普通会话：它读你的
`~/.claude/settings.json`、项目的 `.claude/settings*.json`、你的 `CLAUDE.md`、你的 MCP server、
hooks、skills 和 slash commands——和 `claude` CLI、编辑器插件读的完全是同一批；
它写的也是同一份 `~/.claude/projects/<项目>/<会话>.jsonl`。

所以：

| 你机器上设成……                                          | 从手机派的会话……                         |
| ------------------------------------------------------- | ---------------------------------------- |
| 需要批准（默认）                                        | 把同一个询问送到**你手机上**，而不是终端 |
| `"permissions": { "defaultMode": "bypassPermissions" }` | 无人值守直接跑，和本地一样               |
| 有 `permissions.deny` 规则                              | 照样遵守——agents 不会也无法覆盖它        |
| 开了 auto-memory                                        | 照样写 memory，和本地一样                |

想让远程比本地更谨慎？去改这台机器的 claude 配置。「在 agents 里再配一份」试过并已删除：
两个真相来源意味着没人说得清此刻哪个在生效，而且远程那份会**悄悄赢**。

agents 只多做一件事：把批准这个动作**送出去**——询问出现在你手机上，而不是你够不着的终端里。
30 分钟没人应答的批准按拒绝处理，免得一个被遗忘的询问把会话永远挂在那儿。

## 会话持久化

- 事件历史存在中转的 SQLite 里，和设备无关，随时可回放。
- agents 会话 → SDK 会话的映射存在 `~/.config/agents/sessions.json`（最近 200 条）。CLI 重启后，
  给一个旧会话发消息会把它**唤醒并带着上下文续上**。
- 权限请求不跨重启：挂起的会被丢弃，重发那条消息即可重新触发。

## 中转得是你自己的

这里没有一个公共服务可以注册，这个包里也**没有内置任何中转地址**。每个人部署自己的那一份——
大约两分钟，跑在 Cloudflare 免费额度内。见[项目 README](https://github.com/chaxus/agents#装起来)。

把这个 CLI 指向别人的部署是行不通的：访问密钥就是那份部署的 `AGENTS_KEY`，
握手会返回 `401`，此时 CLI **直接停下并告诉你原因，而不是反复重连**。
（一个永远不会被接受的密钥重试再多次也没用，只会把真正的错误信息淹掉，顺便一直敲别人的中转。）

这把密钥同时就是全部的身份模型，这一点是双向的：拿到它的人能看到你的机器、也能给它们派活。
请像对待 SSH 私钥那样对待它——别贴进 issue、截图或共享的配置里。

## 安全

这个 CLI 会让远端 agent 在你的机器上跑命令、改文件。请按对待暴露在外的 SSH 端口那样的谨慎程度部署——
见 [SECURITY.md](https://github.com/chaxus/agents/blob/main/SECURITY.md)。

## 许可

MIT。属于 [agents](https://github.com/chaxus/agents) 项目。

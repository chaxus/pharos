# @alixex/tether-agent — 设备端 CLI

[English](./README.md)

一台机器上**只需要装这一个东西**。它主动**拨出**连到你的
[tether](https://github.com/chaxus/tether) 中转；任务到达时，用 Claude Agent SDK 在本地托管会话：
消息实时流回网页控制台，需要授权的工具调用会挂起等你在手机上批准，dev server 的预览隧道也走同一条连接。

不需要公网 IP，不用开端口，不用 VPN，不用任何隧道软件。

**前置条件：** Node ≥ 23（本包直接发布 TypeScript 源码，靠 Node 原生的类型擦除运行），
以及本机已装好并登录 `claude`。SDK 复用那份登录态——**不需要 API key**（已实测）。

## 安装

```bash
# 先试一下
npx @alixex/tether-agent@beta

# 或者正式装上——想用常驻服务就必须这样装
npm i -g @alixex/tether-agent@beta
tether
```

首次运行会问中转地址和访问密钥，存进 `~/.tether.json`，然后连上待命。

想让它一直在线（你人在外面时，机器得一直连着）：

```bash
tether install     # launchd 服务（macOS）：开机自启、崩溃重拉、
                   # 不依赖任何终端窗口。用 `tether uninstall` 卸掉。
```

日志：`~/Library/Logs/tether.log`。

**装服务前先全局安装。** 生成的 plist 指向 CLI 启动时所在的目录，而 `npx` 跑的那份在 npm 的缓存目录里，
可能被清理——那时服务会**悄无声息地**再也起不来。plist 还有两个用教训换来的细节：它写的是安装时那个
node 的**绝对路径**（绝不能用 `npx`——launchd 下 stdin 是 `/dev/null`，一遇到询问就永久卡死）；
输出经 `tee` 管道而不是 `StandardOutPath`（Node 对文件是块缓冲，直写会导致日志一直是空的）。

## 命令

```bash
tether            # 运行：连上中转等任务（默认）
tether status     # 这台机器当前是怎么配的；给脚本用加 --json
tether install    # 装后台服务
tether uninstall  # 卸掉
tether help       # 完整参考
tether version
```

退出码：`0` 成功 · `1` 运行失败 · `2` 用法错误或缺配置。
`tether status --json` 输出机器可读的快照（中转地址、每个值的来源、记住的会话、服务状态），
**绝不打印访问密钥**。

设环境变量 `TETHER_URL` 和 `TETHER_KEY` 可以免交互配置。当 stdin 不是终端时——服务、CI、
另一个 agent——这两个是必填的：CLI 会带着说明以退出码 2 退出，而不是傻等一个没人能给的回答。

## 配置 — `~/.tether.json`

```json
{
  "url": "https://tether.xxx.workers.dev",
  "key": "…",
  "name": "mac-mini",
  "projects": ["/Users/me/dev/proj-a", "/Users/me/dev/proj-b"],
  "allowedTools": ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "TodoWrite", "Task"]
}
```

- **`projects`**（可选，默认空）：从手机派活时给你选的目录列表。不填就手动输路径。这些路径会随
  `cli.hello` 上报给中转并存下来，而它们通常包含你的用户名——要不要暴露是你的决定，所以默认什么都不填。
- **`allowedTools`**：可以无人值守直接跑的工具（默认只有只读那些）。没列进去的——`Bash`、`Edit`、
  `Write`……——一律推到浏览器等你批准。
- **`permissionMode`**（可选）：不设就**跟随这台机器自己的 claude 配置**，按
  `<项目>/.claude/settings.local.json` → `<项目>/.claude/settings.json` → `~/.claude/settings.json`
  的顺序读 `permissions.defaultMode`。项目级只能**收紧**、不能放宽：那个文件是提交进仓库的，
  克隆一个仓库不该换来在你机器上免批准执行的权限。显式设置则覆盖一切。
- 保持连接：见上面的 `install`。它会自动重连；在同一台设备上再起一个实例会顶掉前一个。

## 怎么选权限模式

| 你想要的                                             | 配置                                    |
| ---------------------------------------------------- | --------------------------------------- |
| 和你在本地敲 `claude` 完全一致（推荐）               | 不设 `permissionMode`                   |
| 每一步都要在手机上批准                               | `"permissionMode": "default"`           |
| 远程放行一切（**拿到密钥的人就能执行任何东西**）     | `"permissionMode": "bypassPermissions"` |

会话开始时 CLI 会打印实际生效的模式及其来源，例如
`permission mode bypassPermissions (from user)`——拿不准就看日志。

## 会话持久化

- 事件历史存在中转的 SQLite 里，和设备无关，随时可回放。
- tether 会话 → SDK 会话的映射存在 `~/.tether-sessions.json`（最近 200 条）。CLI 重启后，
  给一个旧会话发消息会把它**唤醒并带着上下文续上**。
- 权限请求不跨重启：挂起的会被丢弃，重发那条消息即可重新触发。

## 安全

这个 CLI 会让远端 agent 在你的机器上跑命令、改文件。请按对待暴露在外的 SSH 端口那样的谨慎程度部署——
见 [SECURITY.md](https://github.com/chaxus/tether/blob/main/SECURITY.md)。

## 许可

MIT。属于 [tether](https://github.com/chaxus/tether) 项目。

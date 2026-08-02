# @alixex/tether-agent — 设备端 CLI

每台 Mac 上唯一要装的东西。出站连中转,收派活后用 Claude Agent SDK 在本机跑会话:
消息流回传网页、工具权限挂起等网页批准、顺带承接 dev server 预览隧道。

前提:这台机器上 `claude` 已登录(SDK 复用该登录,**不需要** API key——已实测)。

## 用法

```bash
# 仓库内直接跑(未发 npm 前)
pnpm --filter tether-agent start
# 首次会问中转地址 + 密钥,存 ~/.tether.json;之后直接起

# 常驻(推荐,人在外面只有手机时设备必须永远在线):
cd apps/cli && npx tsx src/index.ts install
# = launchd 服务:开机自启、崩溃自动拉起,与终端无关。
# 日志 ~/Library/Logs/tether.log;卸载 `... uninstall`
# 实现注意:plist 里写的是安装时 node 的绝对路径直接跑 TS(Node>=23),
# 不用 npx——launchd 下 stdin=/dev/null,npx 一询问就永久卡死(踩过)。
```

## 会话持久化

- 事件历史(日志)存在中转的 SQLite 里,与设备无关,随时回放
- tether 会话 → SDK 会话的映射存 `~/.tether-sessions.json`(保留最近 200 条);
  CLI 重启后收到旧会话的消息会**自动复活并 resume**,上下文不丢
- 权限请求不跨重启:重启时挂着的批准会消失,重新发消息会再触发

配置 `~/.tether.json`:

```json
{
  "url": "https://tether.xxx.workers.dev",
  "key": "…",
  "name": "mac-mini",
  "projects": ["/Users/me/dev/proj-a", "/Users/me/dev/proj-b"],
  "allowedTools": ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "TodoWrite", "Task"]
}
```

- `projects`(**可选,默认没有**):网页派活时的目录下拉项。
  留空就只在网页上手输路径。注意这些路径会随 `cli.hello` 上报到中转并存在那边,
  路径里通常含用户名——**要不要给出来由你决定**,别默认填。
- `allowedTools`:免批准放行的工具(默认只读类);**不在列表里的(Bash/Edit/Write…)会推到网页等你批准**
- `permissionMode`(可选):不设 = **跟随本机 claude 配置**,依次读
  `<项目>/.claude/settings.local.json` → `<项目>/.claude/settings.json` → `~/.claude/settings.json`
  的 `permissions.defaultMode`。**项目层只认收紧、不认提权**——那个文件会进仓库,
  克隆一个仓库不该就此获得在你机器上免批准执行的权限。
  显式设置则强制覆盖:`"default"` = 每一步都推到网页批准,`"bypassPermissions"` = 全部放行。
- 常驻:见上面的 `install`;断线自动重连,同设备重复启动会顶掉旧连接

## 权限模式怎么选

| 你想要                                   | 配置                                    |
| ---------------------------------------- | --------------------------------------- |
| 和本机敲 `claude` 完全一致(推荐)         | 不设 `permissionMode`                   |
| 远程每一步都要我点批准                   | `"permissionMode": "default"`           |
| 远程全部放行(**拿到密钥的人可任意执行**) | `"permissionMode": "bypassPermissions"` |

会话启动时 CLI 会打印实际生效的模式和它的来源,例如
`权限模式 bypassPermissions(来自 user)`——不确定时看日志。

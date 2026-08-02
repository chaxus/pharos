# tether-agent — 设备端 CLI

每台 Mac 上唯一要装的东西。出站连中转,收派活后用 Claude Agent SDK 在本机跑会话:
消息流回传网页、工具权限挂起等网页批准、顺带承接 dev server 预览隧道。

前提:这台机器上 `claude` 已登录(SDK 复用该登录,**不需要** API key——已实测)。

## 用法

```bash
# 仓库内直接跑(未发 npm 前)
pnpm --filter tether-agent start
# 首次会问中转地址 + 密钥,存 ~/.tether.json;之后直接起
```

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

- `projects`:网页派活时的目录下拉项
- `allowedTools`:免批准放行的工具(默认只读类);**不在列表里的(Bash/Edit/Write…)都会推到网页等你批准**
- 常驻:`launchctl` 或 `tmux` 里跑着即可;断线自动重连,同设备重复启动会顶掉旧连接

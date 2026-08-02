# docs

> ⚠️ **本目录整体属于上一代实现**(Rust 中转 + ttyd 终端 + OIDC 多租户)。
> 当前栈(CF Worker + 单 CLI)的上手和说明在 [根 README](../README.md)、
> [`apps/relay-cf/README.md`](../apps/relay-cf/README.md)、[`apps/cli/README.md`](../apps/cli/README.md)。
> 转向原因见 [changelog/2026-08-02-pivot-to-cloudflare](../changelog/2026-08-02-pivot-to-cloudflare.md)。

保留这些文档是因为 `apps/relay-rs` / `apps/agent` / `apps/web` 仍在仓库里，
其中的设计思路(多租户隔离、OIDC 资源服务器、跨域鉴权)也仍有参考价值。

| 文件                                                         | 内容                                |
| ------------------------------------------------------------ | ----------------------------------- |
| [getting-started.md](./getting-started.md)                   | 旧栈上手(路线 A 自用 / 路线 B 公开) |
| [multi-tenant-design.md](./multi-tenant-design.md)           | 旧中转的多租户隔离设计              |
| [deployment-progress.md](./deployment-progress.md)           | 旧栈部署推进状态                    |
| [remote-access-cloudflare.md](./remote-access-cloudflare.md) | 早期用 Cloudflare 做远程接入的调研  |
| [shell-integration.md](./shell-integration.md)               | OSC 133 shell 集成(命令切分)笔记    |

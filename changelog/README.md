# changelog / 复盘记录

记录关键**决策**与**踩坑经验**，便于复盘和检查。不是逐次提交的 git log，而是"为什么这么做 / 踩了什么坑 / 怎么解决"的沉淀。

- 一个决策或一类经验一条，文件名 `YYYY-MM-DD-短标题.md`（同日多篇按索引顺序区分）。
- 只记通用经验，**不写任何个人标识**（域名、路径、令牌、邮箱等）。

## 目录

- [2026-08-01 — 架构演进决策](./2026-08-01-architecture-decisions.md)
- [2026-08-01 — 技术踩坑与经验](./2026-08-01-lessons.md)
- [2026-08-01 — 多租户（P0/P1）](./2026-08-01-multi-tenant.md)
- [2026-08-01 — 跨域鉴权（P2a）](./2026-08-01-auth-cross-origin.md)
- [2026-08-01 — 部署形态与身份服务选型](./2026-08-01-deployment-and-idp.md)
- [2026-08-01 — OIDC 返工落地 + 补回归测试（P2b）](./2026-08-01-oidc-rework.md)
- [2026-08-01 — 定位复盘与竞品调研](./2026-08-01-positioning-and-competitive-review.md) ← **动手做新方向前先读这篇**
- [2026-08-02 — 转向：CF 托管 + 单 CLI](./2026-08-02-pivot-to-cloudflare.md)
- [2026-08-02 — 上线第一天：真实使用暴露了什么](./2026-08-02-first-day-in-production.md)
- [2026-08-03 — 多租户（CF 栈）规划](./2026-08-03-multi-tenant-cf.md) ← **规划，未落地**；含 CF 成本模型、WebRTC 量化否决、本地优先候选方案
- [2026-08-03 — 多 agent 与 provider：实测、判断、落地](./2026-08-03-multi-agent-and-providers.md) ← codex 双接口、DeepSeek 兼容层三个坑、「无缓存翻转 harness 排序」

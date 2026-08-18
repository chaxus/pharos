# 2026-08-02 · 转向:CF 托管 + 单 CLI，砍掉终端依赖

Status: implemented

> 决策时间:2026-08-02。触发:2026-08-01-positioning-and-competitive-review 的两条验证路径 (ntfy 零开发试用、官方 Remote Control)
> 都被实际使用否决，理由一致——**对目标用户来说仍然太重**。

## 1. 两次验证的结果

| 方案                                                                      | 结果        | 否决理由                                                               |
| ------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------- |
| ntfy hooks + Tailscale(2026-08-01-positioning-and-competitive-review §5①) | ❌ 配好即弃 | 手机要装 ntfy、全家设备入 Tailscale、每台机器 scp 脚本——"要装很多东西" |
| Claude Code 官方 Remote Control                                           | ❌ 试用后弃 | 有缺陷不好用;且不能从手机发起新任务、仅限续接已运行会话                |

这两次否决给出了比 2026-08-01-positioning-and-competitive-review 更锐利的定位约束：**安装步骤本身就是产品的一部分。**
用户能接受的上限：网页打开就能用 + 每台设备一条命令。多一步都不行。

## 2. 新形态

```
手机/任意浏览器 ──► https://<subdomain>.workers.dev   (CF Worker 托管网页 + 中转)
                          │ WebSocket (Durable Object 路由)
家里每台 Mac    ──► npx agents                        (唯一要装的东西)
                          │ 内嵌 Claude Agent SDK 托管会话
```

三个结构性变化：

1. **中转从 Rust/自托管 → CF Worker + Durable Object(TS)。**
   动机不是语言偏好，是**运维归零**:无服务器、无域名、无证书、免费额度覆盖个人用量。
   附带收益:Worker 直接 import `@agents/protocol`,2026-08-01-architecture-decisions 以来维护的 Rust serde 镜像层消失。
   `apps/relay-rs` 保留不动 (它的 OIDC/隔离/测试是沉淀资产,见 2026-08-01-positioning-and-competitive-review §8),新中转在 `apps/relay-cf`。

2. **会话托管从 ttyd+tmux 终端 → Agent SDK 结构化会话。**
   v1 不做终端。设备端不再依赖 ttyd/tmux,CLI 用 `@anthropic-ai/claude-agent-sdk` 直接起会话：
   - 网页显示结构化消息流 (手机上远好于 xterm)
   - 权限请求 = 网页上的批准/拒绝按钮 (canUseTool 回调转发)
   - 派活 = 选设备 + 选目录 + 输入框
     这同时解决了 2026-08-01-positioning-and-competitive-review §7 的检测问题:**自己托管会话就没有"检测"一说，状态是一手的。**

3. **鉴权从 OIDC → 配对码/共享密钥。** 自用场景，OIDC 是过度工程 (2026-08-01-positioning-and-competitive-review §5③ 已有此判断)。

## 3. v1 范围 (用户拍板，2026-08-02)

✅ 状态看板 (多机 × 会话 × 状态) ✅ 手机派新任务 ✅ 远程批准 ✅ dev server 页面预览 (HTTP 隧道)
❌ 终端接管 (v2 兜底再议，避免 ttyd 依赖回潮) ❌ kanban/记忆层/多 agent 工具 (2026-08-01-positioning-and-competitive-review 红线不变)

## 4. 与 2026-08-01-positioning-and-competitive-review 结论的关系

2026-08-01-positioning-and-competitive-review 说"agents 唯一该做的是汇聚 + 远程",本次不变，只是把**接入成本**提到了同等优先级。
2026-08-01-positioning-and-competitive-review 说"不绑定具体 agent 工具"——v1 违背了这条 (Agent SDK 即绑定 Claude Code),
理由同 2026-08-01-positioning-and-competitive-review §7.4②:只有 Claude Code 有官方托管路径，先用最稳的轨道验证价值，代价明确记录在此。

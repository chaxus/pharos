# 2026-12-13 · 主流模型提供商接入方式与 2026 合规边界（Claude / Codex / Gemini / DeepSeek / Grok）

Status: implemented

## 结论

1. **消费级订阅 OAuth 仅留给各家官方原生 CLI 在本机运行**（Claude Code、Codex CLI、Gemini CLI、Cursor Agent CLI、Grok Build），绝不在 Pharos 内抽取 Token、做共享反代池或跨人复用。
2. **后台自动化（Fleet routines）、跨模型路由与第三方 harness 一律走官方 API Key**，通过本机 `~/.config/agents/config.json` 的 `profiles` 配置，凭证永不出本机。
3. 提供 [`templates/profiles.example.json`](../../../templates/profiles.example.json) 与 [`templates/harnesses.example.json`](../../../templates/harnesses.example.json) 作为开箱合规模板。

## 五大提供商接入方式与政策边界

| 提供商       | 官方方式                                                              | 2026 政策红线                                                                                                | Pharos 合规接法                                                 |
| ------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| **Claude**   | 官方 `claude` CLI（Pro/Max 订阅）；Console API Key                    | 禁止将消费级 Free/Pro/Max OAuth 抽给第三方 harness 或代理池                                                  | 本机直接运行官方 CLI；自动化/无人值守走 `anthropic-api` Profile |
| **Codex**    | 官方 `codex` CLI / ACP（ChatGPT 订阅）；OpenAI API Key                | 订阅登录仅限个人官方客户端，受滑动窗口限制，禁商用/共享反代                                                  | 本机通过 `@agentclientprotocol/codex-acp` 或 OpenAI API Key     |
| **Gemini**   | 官方 `gemini` CLI（`--experimental-acp`）；AI Studio / Vertex API Key | 严禁将消费级账号或 CLI OAuth 接入未授权第三方包装器（易触发封号）；官方第三方 OAuth 试点仅限 Google AI Ultra | 优先使用 AI Studio / Vertex API Key；官方 CLI 仅本机独立运行    |
| **DeepSeek** | 开放平台 API Key（支持 Anthropic/OpenAI 兼容接口）；官方 `dsh`（ACP） | 纯 API Key 计费，无消费级 OAuth 陷阱；遵守限流与对外应用合规要求                                             | 直接配置 `deepseek` Profile 或 `dsh` ACP harness                |
| **Grok**     | 官方终端代理 Grok Build（订阅）；xAI API Key（`api.x.ai/v1`）         | 严格区分消费级订阅与开发者 API，禁止抓取/复用订阅凭证                                                        | 使用 xAI API Key（OpenAI 兼容）或本机运行官方 `grok` CLI        |

## 考虑过但否决的方案

| 方案                                                        | 否决原因                                                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 在 Pharos 内置消费级 OAuth 订阅池化反代（类似非官方代理池） | 违反 Anthropic / Google / OpenAI 2026 条款，存在账号封禁与法律风险；模型路由应由用户自行决定是否挂载本地 `magpie` / LiteLLM 网关并以标准 Profile 接入。 |
| 把模型 API Key 存在 Cloudflare Worker 环境变量里统一分发    | 违背 Pharos「中转不代持模型密钥」的零信任不变式，增大中转泄露爆炸半径。                                                                                 |

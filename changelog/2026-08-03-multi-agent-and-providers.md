# 2026-08-03 · 多 agent 与 provider：实测、判断、落地

> 起点是两个混在一起的诉求：「想支持 codex / deepseek / claude」和「想用便宜的模型跑长活」。
> 拆开之后发现它们是**两件事**,解法相反。本篇记录实测数据和由此定下的界。
> 相关：[多租户（CF 栈）规划](./2026-08-03-multi-tenant-cf.md) 同日，互不依赖。

## 1. 先分类：harness 与 model provider 不是一回事

这是整轮讨论里**最省事的一次澄清**,它把工作量差了一个数量级：

| | 是什么 | 例子 |
| --- | --- | --- |
| **agent harness** | 自己会读文件、跑命令、管会话、要审批 | Claude Code、codex、aider、opencode |
| **model provider** | 只提供模型 API,没有 harness | DeepSeek、月之暗面…… |

「支持 DeepSeek」因此有两种含义：

- **在某个 harness 里配 DeepSeek 模型** → agents **什么都不用做**。它托管的是 harness,
  模型是 harness 内部的事。这跟「配置只有一份——本机的配置」严丝合缝。
- **agents 自己实现 agent 循环去调 DeepSeek API** → 要建工具集、循环、上下文压缩、
  会话持久化、系统提示词。**而且立刻违背「远程 = 本机」**:本机根本不存在
  "agents 的 DeepSeek 会话"这种东西,你没法在终端里跑同一个东西。权限还要第二处配置
  ——CLAUDE.md 记着这个加过两次、删过两次。

**结论：走第一条。** 于是真正的列表是「claude + codex + 其他 harness」,provider 自动被覆盖。
这也回到 2026-08-01 定位复盘的红线：**agents 唯一该做的是汇聚 + 远程**,自己变成 harness 是跨线。

## 2. codex 实测：两个接口，只有一个能用

本机装了 codex,直接问它比查文档准。

| | `codex exec --json` | `codex app-server` |
| --- | --- | --- |
| 事件流 | JSONL ✅ | JSON-RPC ✅ |
| 会话恢复 | `exec resume --last` ✅ | ThreadId ✅ |
| **交互式审批** | ❌ **没有** | ✅ **有完整请求/响应对** |
| 稳定性 | 稳定 | 标 experimental |

`codex exec` 的审批是**启动时定死的策略**(`-s read-only|workspace-write|danger-full-access`),
没有 `--ask-for-approval` 这种东西。而 `app-server` 的 schema 里有：

```
ExecCommandApprovalParams / ApplyPatchApprovalParams
FileChangeRequestApprovalParams / PermissionsRequestApprovalParams
```

**所以 adapter 必须走 app-server。** 走 exec 等于把 agents 唯一的差异化功能对 codex 关掉
——CLAUDE.md 原话：「agents 唯一多做的是**批准的传输**」。

形状几乎能 1:1 映射到现有协议：

```
ExecCommandApprovalParams { callId, command[], cwd, reason }
    → PermissionRequest { requestId: callId, tool: 'Bash', summary: command.join(' ') }
```

**顺带两条**：

- `codex app-server generate-ts` **官方生成 TypeScript 绑定**。加上 Agent SDK 只有 TS/Python
  ——**两个 harness 的官方集成路径都指向 TS**。这是留在 TypeScript 的论据,不是换 Rust 的。
  (换 Rust 还会把 2026-08-02 转向刚消灭的协议镜像层请回来。)
- codex 有个子命令叫 `remote-control`(experimental),名字就是这个项目在做的事,值得盯着。
- codex 的会话存储和 claude 不同(`~/.codex/archived_sessions/rollout-*.jsonl` + 一个 sqlite),
  所以 `transcripts.ts` 的日志索引 / 导出 / token 统计要按 agent 分别实现。

## 3. DeepSeek 实测：兼容层全通过，但有三个坑

用 curl 直接打端点验证(**刻意不经过本机 claude**,零风险)：

| 测试 | 结果 |
| --- | --- |
| 认证 + 基本消息 | ✅ HTTP 200 |
| **tool_use 发出** | ✅ `stop_reason=tool_use`,block 结构完整 |
| **tool_result 往返** | ✅ 喂回去的哨兵值被正确使用 |
| 流式 | ✅ 36 个 SSE 事件 |
| 模型映射 | ✅ opus→v4-pro,sonnet/haiku→v4-flash |
| 缓存字段 | ✅ 全 0,确认无 prompt caching |

**工具调用保真度这一关过了** —— 这是决定 agent 能不能干活的那条。不需要 LiteLLM 之类的 shim,
官方端点直接说 Anthropic Messages 协议。

### 坑 ①：`ANTHROPIC_API_KEY` 在订阅机器上不生效

第一次调用回 401,而**报错里显示的 key 尾号不是配进去的那个**——这是唯一的线索。
机器登录了 Claude 订阅时,裸的 API key 会被忽略(它需要交互式批准),SDK 转而把
**订阅的 OAuth 凭据**发给第三方端点,对面自然拒绝。

**必须用 `ANTHROPIC_AUTH_TOKEN`**。实测它在普通模式和 `--bare` 下都生效,一个变量通吃。

### 坑 ②：花费数字差一个数量级，模型名还记错

```
一句 "PONG":
  SDK 报          $0.1466
  实际约          $0.013         ← 差 ~11 倍
  modelUsage key: claude-opus-4-8   ← 真正应答的是 deepseek-v4-pro
```

SDK 按**请求时用的模型名**查 Anthropic 价目表,不知道是谁应答的。
已改成 profile 会话**整个不报花费**(`costIsReal`),token 数照常报。
理由和项目原有的「只统计 token 不统计钱」是同一条：
**错的数字会被采信,缺的数字会被追问。**

### 坑 ③：模型名要写 Claude 的名字，认不出的静默降级

端点按 Claude 名映射。写 `deepseek-chat` 会落进"认不出"分支 → **静默变成 flash**,
你以为在用 pro。实测确认。

## 4. 核心原理：没有缓存，会把 harness 的排序整个翻转

同一句话，同一个端点，只差一个 `--bare`：

| | 每轮 input tokens | 100 轮基础成本(v4-flash) |
| --- | --- | --- |
| Claude Code 完整 | **28,867** | ≈ $0.40 |
| `claude --bare` | **1,252** | ≈ $0.02 |

**23 倍。** 而这个差价**每一轮都要重付一次**,因为 DeepSeek 没有 prompt caching。

> 在有缓存的家(Anthropic/OpenAI),臃肿的系统提示词被缓存折扣藏起来了。
> 没有缓存,harness 的每轮固定开销就直接变成主导成本。

推论有两条,都不直觉：

1. **选 provider 之前先选 harness**。为按量付费设计的精简 harness(repo map 而非全量喂文件、
   要 diff 而非整文件)在无缓存 provider 上**结构性占优**——这是算术,不是偏好。
2. **省下的钱和省掉的能力是同一件事**。`--bare` 砍掉的 27k tokens 装的正是
   CLAUDE.md、memory、hooks、skills。便宜和能干是同一根轴。

## 5. 落地：provider profile（已提交）

**只加一个选项,不改默认。** 不选 profile 时 SDK 调用**字节级不变**,两侧单测钉死：

```
不选 → Object.keys(options) === ['canUseTool','cwd','resume','systemPrompt']
选了 → 多出且仅多出 ['env','model']
```

形态复用现有 `projects` 的机制(设备自报、手机选择)：

```
CLI 在 cli.hello 自报 profile 的【名字和标签】(不含密钥)
  → 手机派活多一个「模型来源」下拉框,默认「本机默认」
  → task.new 带上 profile 名
  → 设备本地解析,把 env / model 传给 query()
```

四个刻意的选择：

- **密钥不上线**：协议只带名字,中转只存名字,网页只显示标签。单测直接断言序列化结果不含密钥。
- **未知 profile 名大声报错**,不回落到本机默认——静默换 provider 是"到账单才发现"的错。
- **选择不粘滞**：每次开派活面板都重置。上次选了便宜的、这次忘了看,一周后才发现全跑错。
- **profile 随会话固定**：存进 sessions.json,重启恢复用同一个。中途换 provider 会让上下文格式打架。

### 新划的界：派活参数 vs 配置

`env`/`model` 表面上像"agents 又多配了一处东西",很容易被当成先例去加 `permissionMode`。
所以在 CLAUDE.md 里定了判据——**本机自己能不能只为这一次调用改掉它**：

| | 禁传的三个(`settingSources`/`permissionMode`/`allowedTools`) | `env` / `model` |
| --- | --- | --- |
| 是什么 | 机器已经拥有的**配置** | 一次调用的**派活参数** |
| 本机能否单次改 | ❌ 只有全局配置文件 | ✅ `ANTHROPIC_BASE_URL=… claude`、`/model` |
| agents 传了 = | 替用户做决定、悄悄覆盖用户配置 | **保持**"远程 = 本机" |

能单次改,才可以做成派活参数;不能,那就是配置,agents 不许碰。

## 6. 踩坑：自己包了一层已经内置的东西

写了个 `agents exec <profile>` 子命令,用来在终端里跑 profile。约 50 行 + 测试。
**然后发现 Claude Code 内置 `--settings`**,接受文件路径或内联 JSON：

```sh
claude --settings ~/.config/claude-deepseek.json --bare
```

同样效果,零代码,而且只叠加、不碰 `~/.claude/settings.json`。**子命令已删除**,
在 `profiles.ts` 顶部留了一句说明,免得下次再写一遍。

教训和 CLAUDE.md 那条「**先看 ranuts 有没有**再自己写工具函数」是同一条,
只是这次该先看的是**宿主工具自己的 flag**。写包装之前先把 `--help` 读完。

留下的是 `bin/ds.sh`——十几行的试用脚本,只做三件事：从 gitignored 的 key 文件生成
settings、默认加 `--bare`、把参数原样转给 claude。它不是抽象,是个开关。

## 7. 还没验证的

- **MCP 是否穿过兼容层**。推断是"能"(Claude Code 的 MCP 是客户端实现,工具以普通
  tool definition 发出,而普通 tool use 明确支持),但**没实测**。
  失败症状会是"MCP 工具静默消失",属于最难发现的那类。
- **同任务的真实成本对比**(DeepSeek vs 订阅)。单价表会给出过于乐观的结论,
  无缓存 + thinking 默认开 + 白天峰谷翻倍三个因素叠加后的实际倍数,只有实测能答。
- **codex adapter 本身**。app-server 是 experimental,会变;adapter 要隔离干净,
  并把 `codex --version` 记进会话元数据。

## 8. 判断汇总

- **不自建 agent 循环**(跨线,且会打断「远程 = 本机」)
- **不换 Rust**(两个 harness 的官方集成都指向 TS,换语言会请回协议镜像层)
- **多 agent 走 adapter**,codex 必须用 app-server 而非 exec
- **provider 走 profile**,只加选项不改默认
- **先量再优化**：这一轮所有有价值的结论都来自实测,推断部分至少错了两处
  (`ANTHROPIC_API_KEY` 能用、需要 shim),而两处都是"看起来显然"的那种。

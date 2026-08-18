# 2026-08-02 · 上线第一天：真实使用暴露了什么

> 承接同日的 [转向 CF](../implemented/architecture/2026-08-02-pivot-to-cloudflare.md)。那篇记的是**决定**，
> 这篇记的是**上线后几小时内被真实使用打出来的洞**——包括两个"单测永远抓不到"的环境坑，
> 以及最后补测试时，第一条用例就抓到的一个"手工测很难发现"的 bug(§9)。
> 两类缺陷需要两种手段,这篇正好各有例证。

## 1. 手机上用了十分钟，反馈四条

新栈部署完，用户在手机上真用了一轮，回来四条：

| 反馈                                         | 根因                                                                 | 修法                                                                |
| -------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 输入框太小，超一行就看不见                   | textarea 固定高度                                                    | 自适应长高(上限 40vh)，发送后复位                                   |
| 发出去后不知道是断了还是在想                 | 只有事件流，没有**状态**呈现                                         | 底部状态条：已发送 / 执行中 / 等批准 / 断线重连；并用快照校准防悬挂 |
| 为什么还有这么多询问？没跟着本机 claude 配置 | 代码里硬编码了 `permissionMode: 'default'`，**把设备本地配置覆盖了** | 不传该选项 = 跟随本机 settings；想全量批准再显式设                  |
| 设备显示离线                                 | 见 §2                                                                | 见 §2                                                               |

> **教训**：`permissionMode` 那条是自己给自己挖的坑。SDK 默认就会加载 user/project/local settings，
> 我们却硬塞了一个值把它盖掉。**给三方 SDK 传参前，先想清楚"不传"是什么行为**——
> 默认值往往就是用户期望的那个。

## 2. "设备离线"：两个 launchd 硬教训

用户看到设备离线，第一反应是"时间一长就掉线，那出门在外不就干不了活了"。这个担心是对的，
而且当时的实现确实撑不住——CLI 挂在一个交互式会话的后台，会话一关就没了。

修的是常驻(`agents install` → launchd，`KeepAlive` + `RunAtLoad`)。但在这上面连踩两个坑：

**① plist 里不能用 `npx`。**
launchd 启动的进程 **stdin 是 `/dev/null`**。`npx` 一旦要解析/询问什么，就永久挂起——
表现极具迷惑性：**进程活着、日志无报错、WS 也连上了，但收不到任何任务**。
修法：安装时把当前 node 的**绝对路径**写死进 plist，直接跑 TS(Node ≥ 23 原生支持)，零 PATH 依赖。

**② 日志必须经 `tee` 管道。**
用 plist 的 `StandardOutPath` 指向文件时，Node 对**文件**是块缓冲——日志一直是 0 字节，
出问题只能盲猜。改成 `... 2>&1 | tee -a <log>`(管道是行缓冲)后才真正能看到运行状态。

> **共同点**：两个都是**环境差异**导致的，在交互式终端里跑一百遍都不会出现。
> 和 [2026-08-01-lessons](../superseded/process/2026-08-01-lessons.md) 里那个跨进程竞态是同一类：
> **只有在目标环境里真跑起来才会现形。**

## 3. 会话持久化：先想清楚"持久"指哪一层

用户问"要做日志，会话持久化还是要做的吧"。盘点后发现是**半持久**：

- ✅ 事件历史(= 日志)一直是持久的：按 seq 落在中转的 DO SQLite 里，与设备死活无关
- ❌ 缺的是"跨 CLI 重启还能续聊"：agents 会话 → SDK session 的映射只在内存里

所以修的面很小：把映射落盘 `~/.config/agents/sessions.json`(保留最近 200 条)，
收到旧会话消息时自动复活并 `resume`。**对话内容本身 Claude Code 已经存在磁盘上了，
我们只需要记住那把钥匙。**

验证方式值得记：让 agent 记一个暗号 → **杀掉整个 CLI 进程** → 新进程收到追问 → 答出暗号。
比"看代码觉得对"可靠得多。

## 4. 开源卫生：个人配置不能进版本库

用户提醒："一些域名和配置应该走变量，别人 fork 了无法使用。"

当时 `wrangler.jsonc` 里硬编码着个人域名。修法：

- `wrangler.jsonc`(入库)只放**通用**配置——fork 后直接 `deploy` 就能用 workers.dev
- `wrangler.local.jsonc`(gitignore)放个人域名路由
- `bin/deploy.sh` 优先用 local，没有就用通用

顺带把误入库的构建产物 `public/` 移出版本库。

> **判断标准**：一个陌生人 clone 下来，能不能不改任何文件就跑起来？不能，就是配置泄漏进代码了。

## 5. 设计体系统一

网页从"无构建 vanilla"重构成 vite + ranui/builder(响应式 signal/For/Show)，
组件用 r-button / r-icon / r-theme-switch / message，样式全走 `--ran-*` token。

两个具体收获：

- **ranui 的 primary 是单色的**(`--ran-color-primary: var(--ran-gray-1000)`，深色模式翻成近白)，
  蓝只留给 focus ring。第一版 PWA 图标画成了蓝+绿，与体系不符，重做成黑底白图形。
  **用别人的设计体系前，先去读它的 token 定义，别照着"感觉"配色。**
- **`Show` 会卸载 DOM**。语音、autosize 这类"挂载后命令式接线"的元素放进 `Show` 里会失效，
  要用 `display` 切换的常驻层。

## 6. 多语言：英文是基准

用户定调："当前项目默认 en 英文环境，中文简体是支持的多语言的一种。"

于是 `web/lib/i18n.ts` 里 **en 是基准字典**(类型来源 `keyof typeof en`)，中文按同一批键翻译，
缺键回落英文。语音识别语种跟着界面语言走，并映射成完整 BCP 47 标签
(`en` → `en-US`：只给 `en` 有的浏览器会拒识)。

## 7. 第二轮反馈:两个真 bug 和一个反直觉的限流

**① 点停止后再发消息,永远停在"运行中"。**
`stop()` 把 `stopped` 永久置真,之后每一轮 `runTurn` 开头就 `return` 掉;
而中转那边已经按 `task.msg` 记了 user 事件、把状态标成 running——两边各自"正确",
合起来就是会话假死。改成 generation 计数:stop 只作废*此刻排队中*的轮次,新消息照常开新一代。

> **教训**:布尔标志表达"临时中断"几乎总是错的。中断有生命周期,布尔没有。

**② 本机设了 `bypassPermissions`,远程还在反复问。**
查 SDK 类型定义才找到根因,有两层:

- SDK 会**过滤掉**来自设置文件的提权模式(`filterEscalatingDefaultMode`)
- `bypassPermissions` 不配 `allowDangerouslySkipPermissions: true` 会**静默回落**成 `default`

所以"不传 permissionMode = 跟随本机配置"这个假设是错的。现在显式读本机 settings 再传回去,
信任分层照抄 CLI:`local > project > user`,其中 **project 层只认收紧、不认提权**——
那个文件会被提交进仓库,克隆一个仓库不该就此获得在你机器上免批准执行的权限。

**③ 限流:两次都是先写错再被自测打脸。**

第一版把失败计数放内存里,注释还写着"DO 被驱逐等于计数清零,而那本身就需要时间"。
实测连发 12 次错误密钥**全部放行**——因为开了 WebSocket Hibernation,DO 空闲就休眠,
内存变量随之清零。改存 SQLite 才生效。

第二版逻辑是"先查限流,再验密钥"。生效了,然后**把自己锁在外面 10 分钟**——
这意味着任何人只要狂发错误请求,就能 DoS 掉唯一的合法用户。改成:
密钥正确永远放行,只有失败路径才计数和拦截。

> **共同点**:两次都是"写完觉得对",跑一下才发现反了。
> 安全相关的代码尤其不能只靠推演——**它失效的时候是静默的**。

## 8. 手机上的 slash 命令

用户问"想看 `/model` 和 `/usage`,手机上有没有更方便的方式"。
实测 Agent SDK 直接处理 prompt 里的斜杠命令(返回真实用量报告),
于是在会话页输入框上方加了一排 chip:`/usage` `/model` `/context` `/compact`,点一下就发。
要带参数(`/model opus`)在输入框里自己打。

## 9. 补上测试:第一条用例就抓到一个新 bug

§7 那三条全是"写完觉得对、跑一下才发现反了",所以接着把测试补了:
relay-cf 32 项(`@cloudflare/vitest-pool-workers`,跑在**真实 workerd** 里)+ CLI 22 项。

**写完当场抓到一个刚引入的 bug**:§7① 修停止卡死时用了 `++this.generation`,
但那意味着**连发两条消息时,第一条会被第二条作废**——只有 stop 才该作废轮次。
改成只有 `stop()` 推进的 `epoch`。这个 bug 手工测很难发现(要连着快发两条),
单测第一条用例就红了。

两条写测试时踩的坑,值得记:

- **测试不能依赖机器上的真实配置**。权限解析的用例一开始直接读 `~/.claude/settings.json`,
  本机恰好是 `bypassPermissions`,于是"project 层提权应被忽略"这条**假绿**——
  它忽略了 project 层没错,但回落到 user 层拿到了同一个值。改成隔离 `process.env.HOME`。
- **同一测试文件里 DO 存储是共享的**。限流用例互相污染,最后一条期望 401 却拿到前面攒下的 429。
  涉及计数的用例要在 `beforeEach` 里清表。

> 这两条和 §7 是同一个道理:**没跑过的东西不算数**,测试自己也一样。

## 10. 工具结果与 `/` 补全

**工具结果**:此前只显示"调了什么工具",不显示"结果是什么"——手机上验收信息不全。
SDK 的 tool_result 是以 `type: 'user'` 消息回来的(标准 Anthropic 格式的 tool_result 块),
用 `tool_use_id` 配回对应的调用。网页上折叠展示,展开才看输出;
输出在设备侧就截断到 4000 字符(Read 一个大文件能有几十万字符,手机看不了,
中转的历史预算也扛不住)。

**`/` 补全**:输入 `/` 弹候选,上下键选、回车确认、Esc 关,移动端可直接点。
需要参数的命令(`/model`)选中后只补进输入框,不直接发。

这一段又踩了两个自找的坑:

- **菜单渲染出来了却看不见**。它被放进了 `.slash-bar`,而那个有 `overflow-x: auto`——
  **overflow 会裁掉绝对定位的子元素**。DOM 里查得到、classList 也对,就是不显示。
  改成用一个专门的 `.composer-area` 当定位基准。
- **`/model ` 打了空格还在弹菜单**。单测先写了期望(打空格 = 开始输参数 = 让位),
  实现里用 `trimEnd()` 把尾空格吃掉了,于是不符。改成检测原始输入里的任何空白。

> 前者提醒:**"元素存在"和"元素可见"是两件事**,调试时先量 `getBoundingClientRect()`。
> 后者又一次说明:先写下期望的行为,比照着实现补断言更容易发现自己想岔了。

## 11. 日志、导出与 token 统计

先说一个被证据推翻的怀疑。"远程会不会和本机不一致"——我原以为根因是 Agent SDK 的
`settingSources` 默认值。**实测三种配置对比后结论相反**:SDK 0.3.220 在省略该选项时
"all sources are loaded (matches CLI defaults)",agents 现在的写法与显式传
`['user','project','local']` 结果完全相同——CLAUDE.md 注入了、slash commands 和 MCP server
都加载了;只有 `settingSources: []` 才会断开。探针的做法是**把所有工具都拒掉**,
这样能答上暗号就只可能来自注入的上下文——第一版探针没禁工具,agent 直接去读了文件,
差点得出假阳性的结论。

> 当时以为"唯一与本机不一致的地方是**故意的**——默认只放行只读工具"。
> **这句话是错的**,见下面 §12:那个白名单不是收紧,是覆盖。

第二个发现改变了整个设计:**完整日志早就在设备上了**。SDK 写的就是
`~/.claude/projects/<slug>/<sessionId>.jsonl`,和 claude CLI、VS Code 插件**同一份、未截断**,
每条消息带 `usage`。而中转 DO 里那份是**有损副本**(每会话 1500 条、单条 2 万字符、
读取 700KB 预算)。所以日志和导出**不另起炉灶**,而是去索引已有的那份:

- 协议加了一族 `dev.req` / `dev.res`(`log.index` / `log.read` / `usage.stats`),
  中转只转发不存储——存一份陈旧的 token 数只会是更差的答案。
- `usage.stats` 覆盖**这台机器上的全部会话**,包括你在终端和编辑器里直接跑的。
  手机上想知道的是"这台机器烧了多少",不是"我派的活烧了多少"。
- 只统计 token 不统计钱:transcript 记录 usage 但不记录价格,内置一张会过期的价目表
  是在**静默地**编数字。花费只在 agents 托管的那轮从 SDK 的 `modelUsage` 里如实报。
- 协议里的 `agent` 字段现在只有 `'claude'`,是留给以后接 codex 的扩展位。

第三个:**token 数据每轮都回来了,只是被丢了**。result 消息上挂着 `modelUsage`
(按模型分的 input/output/cache/cost),此前只取了 `total_cost_usd`。

这一段的坑:

- **`tsc --noEmit` 不检查 web/**。改了 `lib/format.ts` 的导出后 tsc 全绿,
  真正报错的是 `vite build`。网页代码的检查以构建为准。
- **变量动态 import 在 vite 下不可用**。测试想每次拿一份新模块,写了
  `import(\`../src/transcripts.ts?t=${Math.random()}\`)` → "Unknown variable dynamic import"。
正确的修法不在测试里而在源码里:`~/.claude/projects` 改成**每次调用时**解析,
  而不是模块加载时算一次——HOME 是环境状态,加载时定死本来就是错的。
- 导出的 Markdown 里工具命令要**围栏**而非内联:Bash 命令可能含反引号和换行,
  内联会破坏整篇文档;围栏长度还要长过命令里最长的反引号串。

测试从 67 增至 119 项。新覆盖的都是**错了也不报错**的地方:路径穿越必须被拒
(浏览器不是信任边界,共享密钥才是)、分块读取要能跨 UTF-8 边界还原、
usage 按天×模型分桶且按会话去重、`dev.res` 只回给发问的那个网页而不广播
(日志里有路径和花费)。

## 12. 「远程 = 本机」补齐最后两处

上一节说"配置一致性已经是对的"。**只对了一半**——把标准从"memory 读得到"提高到
"体验完全一致"之后,又量出两处真实差异,而且第一处的方向和我自己写的注释正好相反。

**① `allowedTools` 不是限制,是覆盖。** 代码里那行注释写着"只读工具无人值守跑,写和执行推到网页",
读起来像是收紧。实际语义是 SDK 警告里说的:

> Bare allowedTools entries auto-approve the whole tool **before the callback is consulted**.

也就是说那 7 个工具会被**无条件放行**,连你 `settings.json` 里的 deny 规则都盖掉——
tether 在**擅自放宽并覆盖用户配置**。同一次实测还确认:项目自己的 `permissions.allow`
规则本来就是生效的(`Bash(echo:*)` 直接放行,没走手机)。所以删掉默认值不是"为了方便放松安全",
而是**修掉一处越权**。(当时还留了个"显式配了才传"的开关,§13 里连那个也删了。)

**② 省略 `systemPrompt` 不等于 CLI 的提示词。** 文档没写默认值,用 token 数量量出来:
**23590 vs 27164**——省略时比 `{ type: 'preset', preset: 'claude_code' }` 少约 3.6k token。
差的那部分正是让 agent 记笔记、用 memory、守项目约定的那些指引。现在显式传预设。

关于 memory 的结论:auto-memory 由设置里的 `autoMemoryEnabled` 控制,而**设置是共用的**,
tether 不需要为它做任何事;探针里 agent 把经验写进了项目的 `CLAUDE.md`——那也是本机上的文件,
和本地会话的做法一致。

> 方法论上值得记一笔:第一版探针**没禁工具**,agent 直接去读文件把暗号找出来了,
> 差点得出"memory 正常"的假阳性。**要证明某个信息来自上下文,就得先切断它自己去取的路。**

一致性这三条错了都是**静默的**(界面照常、任务照跑,只是配置被绕开),所以钉进了单测:
系统提示词必须是预设、`settingSources` 必须不在选项里、没配 `allowedTools` 时
这个键**根本不能出现**。测试 119 → 124。

同轮把 ranuts 升到 `0.4.0-alpha.2`,`web/lib/format.ts` 从内联实现塌缩成一行 re-export,
`lib/voice.ts` 和 `lib/autosize.ts` 整个删掉,换成 ranuts 的 `createSpeechRecognizer` /
`autosizeTextarea`。清空输入框后要 `dispatchEvent(new Event('input'))` 通知 autosize 收缩,
直接改 `style.height` 是绕过它。

## 13. 把整个权限层删掉

§12 修了两处不一致,但保留了 `permissionMode` 和 `allowedTools` 两个"可选覆盖"。
用户的要求更彻底:

> 项目不应该擅自加权限。使用 claude 或者 codex，就应该和本机是完全一致的才对。
> 只有本机和项目一份配置，不然容易搞不清楚情况。

这条比"修 bug"更根本:**两个真相来源本身就是 bug**,哪怕两边此刻碰巧一致。
于是又做了一次实测,问题是"`claude-settings.ts` 到底在补什么"。

答案:**什么都不补**。本机 `~/.claude/settings.json` 设成 `bypassPermissions` 时,
`query()` 里**什么权限选项都不传**,`canUseTool` 根本不会被调用——
SDK 自己完整读取并应用了本机的权限配置。那个模块当初的立论
("SDK 会过滤设置文件里的提权模式,所以必须自己解析再传回")在 0.3.220 上不成立;
更糟的是它还发明了一条**本机 claude 并没有的规则**:"project 层只能收紧不能提权"。
那是替这台机器做决定。

所以整个删掉:`claude-settings.ts` 及其 13 项测试、config 里的 `permissionMode` 和
`allowedTools`、启动时打印的 "permission mode X (from Y)"。现在 `query()` 只传四个选项——
`cwd`、`resume`、`systemPrompt`、`canUseTool`——并用 `Object.keys(options).sort()` 全等断言钉死,
**以后多传一个都会红**。

> 唯一保留的 agents 自有策略:批准 30 分钟无人应答按拒绝处理(否则会话被永久挂住)。
> 它只会更保守,不会放宽。

**探针踩的两个坑**,都属于"测出来的结论其实是环境给的":

- 第一版把 fixture 放在临时项目里测 `bypassPermissions`,结果三组全"通过"——
  因为**本机 user 级设置就是 bypassPermissions**,fixture 根本没参与。
- 改用伪造 HOME 隔离,结果 claude **登录态也绑在 HOME 上**,四组全 "Not logged in"。
  最后靠"本机恰好是 bypass"这个已知事实反过来做 A/B(传 vs 不传),才拿到干净结论。
- 中途还怀疑是继承了 `CLAUDECODE` 等环境变量,`env -u` 全剥掉重跑,结论不变——排除掉了。

> 一句话:**测之前先问"这台机器上有什么会替我回答这个问题"**。

## 14. 仍然欠着的

- 预览隧道不支持 WebSocket / HMR
- Mac mini 尚未接入;npm 包名已就位(`@alixex/agents-cli`)但尚未发布
- **离线归档**(IndexedDB)未做:ranuts 的 `WebDB` 现在已经可用(0.4.0-alpha.2 已发布并接上),
  只是这一轮没做——导出走的是设备上的原始 transcript,不依赖它。
- **SECURITY.md 还停留在上一代栈**(OIDC / ttyd / 每设备令牌),而当前栈是单一共享密钥。
  README 指着它当威胁模型,内容却对不上,需要重写。

# 2026-08-18 · 把自己手写的一批工具换成 ranuts

Status: implemented

## 问题

AGENTS.md 第一条工程约定就是「先看 ranuts 有没有再自己写工具函数」，但实际盘下来仓库里有一批重复：

- **base64 编解码有三份**。`apps/relay-cf/src/index.ts` 的 `b64`/`unb64` 跟 ranuts 的 `bytesToBase64`/`base64ToBytes` **实现几乎逐字相同**，连 `0x8000` 分块常量都一样；`web/lib/device-query.ts` 里又内联了第三份解码循环。
- `apps/cli/src/login.ts` 手写了 `sleep`，ranuts 有 `delay`。
- `web/auth-store.ts` 裸用 `localStorage`。这一条不只是重复，是**真实缺口**：Safari 无痕模式下 `setItem` 抛 QuotaExceededError，而「同意条款」是访客进入应用的必经一步，抛在那里就是点了没反应。

## 决策

依赖从 `ranuts@0.4.0-alpha.2` 升到 `0.4.1-alpha.1`，然后：

| 换掉的                                                                     | 换成                                                                |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `b64` / `unb64`（relay index.ts）、device-query 内联解码、Ed25519 公钥解码 | `bytesToBase64` / `base64ToBytes`                                   |
| `b64url` / `unb64url`（auth.ts）                                           | `bytesToBase64Url` / `base64UrlToBytes`（按原名 alias，调用点不动） |
| `safeEqual`（auth.ts）                                                     | ranuts 同名实现，auth.ts 保留再导出                                 |
| `randomChars`（accounts.ts）                                               | `secureRandomString`（多了拒绝采样，取模偏差消失）                  |
| 三处 `…[truncated]` 手写截断                                               | `truncateWithMarker`                                                |
| `fence` / CSV 转义 / slug（export.ts）                                     | `fenceCode` / `csvEscape` / `slugify`                               |
| `download`（export.ts）                                                    | `saveFileToDisk` 的薄封装                                           |
| device-query 的手写字节拼接                                                | `concatBytes`                                                       |
| `sleep`（login.ts）                                                        | `delay`                                                             |
| 裸 `localStorage`（auth-store.ts）                                         | `localStorageGetItem` / `localStorageSetItem`                       |

反向的部分——本仓库造的、有普适价值的东西——都已落进 ranuts 并随 `0.4.1-alpha.1` 发布：`safeEqual`、base64url 两向、`secureRandomString` / `secureToken`、`concatBytes`、`truncateWithMarker`、`fenceCode`、`slugify`、`csvEscape`。

三处 base64 **故意留着不换**：`test/auth.test.ts` 和 `test/isolation.test.ts` 里的编解码是测试自己的一份独立实现，换成生产代码用的同一个函数会让断言变成同义反复；`hub.ts` 那句 `btoa('device offline')` 是个 ASCII 字面量，绕一趟 TextEncoder 只会更长。

## 被否决的方案

**（一度否决，后来推翻）`download()` 换成 `saveFileToDisk`。** 当时的否决理由是一个具体的破坏：transcript 导出在调用前有一段 `await readTranscript(...)`（多轮设备往返，可能好几秒），而 `showSaveFilePicker` 要求**未过期的用户手势**——await 之后手势已失效，选择器抛 SecurityError，等于把能用的 anchor 下载换成会抛异常的选择器。

让这条否决成立的其实是 ranuts 的一个缺陷：`saveFileToDisk` 对非 AbortError 一律 `throw`，而下面那条不需要手势的 anchor 降级路径本来能救。修成"失败即降级"并随 `0.4.1-alpha.1` 发布后，否决不再成立，已换上：CSV 导出是同步调用、手势还在，因此拿到真正的保存位置选择器；两个 transcript 导出照旧走降级路径，跟以前行为一致。

**不升 ranuts，只把重复的删掉指向本地一份。** 少一次依赖升级的风险。否决理由：那只是把三份变两份，而「先看 ranuts 有没有」这条约定的意义正是让这类代码有一个家。

**顺手把 `concatBytes` 也用上。** 它就是给 device-query.ts 那个场景写的。第一轮时它还没发布，所以推迟；`0.4.1-alpha.1` 发布后已换上。

## 后果

- 删掉约 60 行重复实现，本仓库不再自己实现 base64、常数时间比较、CSPRNG 随机串或 Markdown 围栏。
- 无痕模式下同意条款不再抛异常（失去的是持久化，不是那次点击）。
- 两处顺带的行为改进，都来自 ranuts 版本更严谨：配对码不再有取模偏差；导出文件名不会再出现 `…-report-.md` 这种截断后残留的尾横线。
- 一处行为变化值得知道：CSV 导出现在会给以 `=`/`+`/`-`/`@` 开头的单元格加前导单引号（防表格软件把它当公式执行）。token 报表里的值都是日期、模型名和非负数字，所以实际输出不变；但 provider 若给出以 `-` 开头的模型名，那一格会多一个引号。
- 229 个测试与四个门禁不变，全绿。

# 2026-08-18 · 全量依赖升级：ACP SDK 跨大版本，以及它暴露出来的两处过期事实

Status: implemented

把工作区所有依赖升到最新（`pnpm outdated -r` 现在为空）。绝大部分是补丁号，值得记的只有三件事。

## 分批升，不是一把梭

顺序是：低风险补丁 → `@types/node` → `vite` → `ranui` → `@agentclientprotocol/sdk`，每批之间跑
`typecheck` + `test`。理由很实际：这一批里有一个跨大版本（ACP SDK 0.25.1 → 1.3.0）和两个跨两个
大版本（`vite` 6 → 8、`@types/node` 22 → 26），混在一起升，红了就得靠二分法把刚才做的事再做一遍。

分批的收益立刻兑现了：第一批（`tsx`/`ws`/`wrangler`/`workers-types`/`vitest-pool-workers`）之后
`tsc -p web` 报 **TS2882**，`import './style.css'` 找不到声明。`vite` 那批还没升，版本纹丝没动——
真正的原因是解析器重新提升之后，原先**碰巧**由某个依赖提供的 `declare module '*.css'` 不再可见了。
如果这批跟 `vite` 一起升，第一反应一定是怪 vite 8。

修法是 `web/env.d.ts` 显式声明。这个项目的 `tsconfig` 故意写着 `types: []`（控制台跑在浏览器里，
不该看见 Node 的全局），代价就是没有任何包能替它兜底——那么这一行就该自己写。

## ACP SDK 1.3.0 让两句注释变成了假话

升级本身零代码改动（`ClientSideConnection` / `ndJsonStream` 签名未变，包的主入口仍然锁在 stable v1，
v2 在 `experimental/v2` 子路径下），但 v1 的方法表已经跟写这些注释时不一样了：

1. **`session/load` 和 `session/resume` 现在存在**，由 agent 自己的 `loadSession` capability 决定。
   `acp.ts` 和 AGENTS.md 里"ACP 的会话只能新建，没有 resume"这句话，写的时候（SDK 0.25）是对的，
   现在是错的。已改成陈述**我们的选择**："这台设备只新建、从不 load"——行为一个字没变，
   `HarnessCapabilities.resume` 默认仍是 `false`，复活的会话仍然明说自己是全新上下文。
   真要实现 load，得按 harness 持久化 ACP session id 并回放 `session/load` 推回来的内容，值得做，这次没做。
2. **`PROTOCOL_VERSION` 改成从 SDK import**，不再手抄一份 `const PROTOCOL_VERSION = 1`。
   编码在 SDK 手里，我们协商的版本必须是它真正会说的那个；两份常量迟早会各说各话，而且不会报错。

这条经验值得单独记：**注释里写"截至协议 0.25"这种版本断言，等于给自己埋一颗定时炸弹**——依赖会升，
断言不会跟着升，而 CI 查不出一句过时的散文。所以现在这两处都不再引用协议版本号，改为描述本仓库的行为。

### 被否决的方案

- **顺手把 `session/load` 实现了**：这是一个功能，不是一次升级。混进依赖升级的提交里，会让
  "升级后行为变了吗"这个问题无法回答。已在注释里记下入口，谁做谁开新的一篇。
- **继续手抄 `PROTOCOL_VERSION = 1`，只改注释**：省一个 import，换来一个"两处常量可能不一致且
  静默"的坑。SDK 的主入口本来就锁在 v1，import 它今天等价、明天更安全。
- **升到 `experimental/v2`**：名字里就写着 experimental。这个项目驱动的 harness 本来就年轻，
  再叠一层不稳定的协议面，出问题时分不清是谁的锅。

## `zod` 是 peer，没有显式声明

SDK 1.3.0 新增 `zod: ^3.25 || ^4` 的 peerDependency，本地由 pnpm 自动装上了（4.4.3）。
**没有**把 zod 写进 `apps/cli` 的 dependencies：这个仓库一行 zod 都不 import，声明一个自己不用的包，
版本还得跟着 SDK 的区间走，是把别人的约束抄进自己的清单。

风险如实记下来：`@alixex/agents-cli` 是要发布到 npm 的，如果哪个用户的包管理器没有开
auto-install-peers，ACP harness 会在 import 时炸。**当天就验掉了**：从 tarball 用 npm 装一遍，
`node_modules/zod` 确实在（见[发布产物必须是 JavaScript](./2026-08-18-publishable-packages.md)），
CI 的 `publishable` job 用的也是 npm，所以这条行为一旦变化会红。

## 版本号收拢进 catalog，依赖本身留在原地

`ranui` 一度在根目录和 `apps/relay-cf` 各写一个版本（0.5.0-alpha.2 / 0.4.2-alpha.2），谁也没发现。
原因很简单：它不在 catalog 里。所以剩下 7 个包全部进了 catalog，现在**任何第三方版本号只在
`pnpm-workspace.yaml` 一处出现**，各包写 `catalog:`：

```
$ grep -hnE '"[^"]+": "\^?[0-9]' package.json apps/*/package.json packages/*/package.json
（无输出）
```

其中两个刻意用精确版本而不是区间：`@agentclientprotocol/sdk`（一天之内 0.25 → 1.3 且协议方法表
跟着变了，升它该是个决定）、`ranui`/`ranuts`（alpha，浮动的 alpha 等于 nightly）。

根目录那两条 `ranui`/`ranuts` 依赖直接删了——工作区根**一个源文件都没有**，不 import 任何东西，
它们是上一次顺手升级留下的，唯一作用是给版本漂移多开一个地方。

### 被否决的方案

- **把 runtime 依赖也提到根目录**：这是最初被问到的方向，但对发布包是错的。`@alixex/agents-cli`
  和 `@alixex/agents-protocol` 要发到 npm，用户装的就是那份 package.json，而工作区根是
  `private: true`、永不发布。依赖挪上去 = 用户装到一个不声明任何依赖的包。**版本收拢和依赖收拢
  是两回事**，catalog 只做前者，这正是它对 monorepo 的价值。
- **把 devDependencies 物理提到根**：技术上可行（实测 pnpm 会把根的 `node_modules/.bin` 一并放进
  子包脚本的 PATH，`pnpm --filter X dev` 照跑）。没做，因为子包 package.json 会不再自描述——
  哪个包需要 wrangler、哪个需要 vitest，得靠猜。收益只是少几行，代价是可读性。
- **catalog 只收工具链，业务依赖不管**：漂移的恰恰是业务依赖（`ranui`）。分两套规则等于要记住
  哪套管哪里。

## 顺带

- `vite` 6 → 8 之后控制台产物从 170.6 kB 涨到 180.4 kB（gzip 46.7 → 51.3 kB）。没有查因，
  记在这里，等哪天真的关心体积时它是起点。

## 相关

- [格式化门禁与两处拆分](./2026-08-18-format-gate-and-two-splits.md) — 同一天的另一批清理
- [ACP harness 接入](../feature/2026-08-17-acp-harnesses-and-composer-takeover.md) — harness 层为什么长这样

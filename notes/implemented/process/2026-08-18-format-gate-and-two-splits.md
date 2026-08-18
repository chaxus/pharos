# 2026-08-18 · 格式化上门禁、两个文件按职责拆开、notes 洗掉真实标识

Status: implemented

一次通读仓库带出来的四件事，都属于"规矩写下来了但没人执行"这一类。逐条记的是**为什么这么修**，
不是修了什么（那部分 git 有）。

## 1. CLI 的 bin 入口指向不存在的文件

`apps/cli/package.json` 的 `bin.agents` 写的是 `./bin/agents.js`，磁盘上只有 `bin/tether.js`——
[改名](../feature/2026-08-09-shipped-multi-tenant.md)那天漏掉的一个文件。两份 README 都在教用户
`npx @alixex/agents-cli` 和 `npm i -g`，两条路径都会直接 ENOENT。

之所以九天没人发现：**本地开发从不走这个入口**。`pnpm start` 是 `tsx src/index.ts`，launchd 装的服务
是 `node src/index.ts`（见 `daemon.ts`），测试直接 import 模块。`bin/` 那个文件只有 npm 安装后才会
被执行，而[包还没发布](../feature/2026-08-09-shipped-multi-tenant.md#5-用户的几个决定记下来避免以后又讨论一遍)。

**留下的护栏**：当天就补上了，而且比原计划早——因为"发布前跑一次 `npm pack` 再从 tarball 装一遍"
这件事一做，立刻发现修好 bin 路径**根本不够**，包仍然装不起来。
见[发布产物必须是 JavaScript](./2026-08-18-publishable-packages.md)。

## 2. `prettier` 只写不查

`pnpm format` 一直存在，`pnpm check` 里却没有对应的检查项，于是漂移攒到了 **33 个文件**——
包括 `packages/protocol/src/control.ts` 这种线协议的单一真源。现在 `format:check` 进了 `check`
和 CI 的 gates job。

同时加了 `.prettierignore`：`pnpm-lock.yaml` 归 pnpm 管，让 prettier 重排它会跟解析器打架，
并且把每次依赖变更的 diff 都污染成空白字符；`apps/relay-cf/public/` 是构建产物。

### 被否决的方案

- **不加门禁，靠自觉**：这正是当前状态，结论是 33 个文件。"写下来的规矩必须可执行"是这个仓库
  [已经付过学费](./2026-08-17-repo-gates-and-notes-tree.md)的判断。
- **只对 `*.ts` 上门禁，markdown 放过**：markdown 恰恰是漂移最多的（notes 占了 11 个文件）。
  而且分两套规则意味着要记住哪套管哪里，比统一一套贵。
- **在 pre-commit hook 里 `--write`**：自动改写提交内容会让本地 diff 和实际提交不一致，
  一旦 hook 因为任何原因没跑，CI 还是得再查一遍——那不如只留 CI 这一处。

## 3. `hub.ts` 和 `acp.ts` 都卡在 497/500

[尺寸棘轮](./2026-08-18-ratchet-and-readback.md)当前基线是空的（零豁免），而这两个文件离上限
只剩 3 行——下一次改动会撞门禁，那时候的人在赶别的活，最省事的选择是 `--write` 记一条新基线，
棘轮就从此松了一格。**趁没人赶时间的时候拆，是这个门禁能长期有效的前提。**

两处都按"有各自变化理由"来切，不是按行数切：

- `hub.ts` → `env.ts`：`Env` 是**部署配置面**（fork 必须设什么、每样东西默认关不关），跟"路由
  WebSocket"没有关系。证据是 `api.ts` 早就在 `import type { Env } from './hub.ts'`——为了拿一个
  binding 而穿过路由层，说明它本来就放错了地方。
- `acp.ts` → `acp-translate.ts`：从 wire 上读 `unknown` 的那四个函数是**针对某个 ACP 版本**写的
  （今天是 0.25），而旁边的 host 是针对子进程生命周期写的，后者不怎么动。协议升版时该开的是
  前一个文件。它还是纯函数，不启动任何东西就能测。

拆完 448 / 451 行，基线仍然是空的。

### 被否决的方案

- **调高上限到 600**：上限的数字本身不重要，重要的是它是否被执行。一旦为了让路而改数字，
  下次同样可以改。
- **`verify-file-size.mjs --write` 记两条基线**：AGENTS.md 明说"Split by responsibility rather
  than recording a new one"。基线是给**历史遗留**留的口子，不是给今天的文件用的。
- **按行数机械对半切**：会得到 `hub-part2.ts` 这种没有独立职责的文件，读的人每次都要两边跳。

## 4. notes 里的真实域名和 GitHub 数字 id

`2026-08-09-shipped-multi-tenant.md` 按"仓库现在是私有的，公开前再洗"的前提原样记了
`agents.example.com` / `auth.example.com` / 真实 `gh:` id，并在 `notes/README.md` 里留了一句提醒。
那句提醒挂了九天，靠这次通读才捡回来。

已全部换成占位符（`agents.example.com` / `auth.example.com` / `gh:<id>`），真值只留在 gitignore 的
`wrangler.local.jsonc`。`notes/README.md` 和 AGENTS.md 的措辞也从"公开前必须洗"改成"一律用占位符"。

### 被否决的方案

- **保持原样，等要公开时再洗**：就是这次被证伪的那个方案。"仓库私有"只说明**还没泄露**，
  不说明可以写——私有仓库会被加协作者、会被 fork 到组织里、会在某天被翻成公开，而那一刻
  没有人会想起去读九天前的一句提醒。
- **加一个扫真实域名的门禁**：正则要么漏（域名千奇百怪）要么误报（`example.com` 之外的合法引用、
  第三方文档链接）。这条靠的是写的时候的习惯，不是靠机器——所以改的是 `notes/README.md` 的规矩
  本身，让"用占位符"成为默认写法，而不是事后补救。

## 相关

- [仓库门禁与 notes 树](./2026-08-17-repo-gates-and-notes-tree.md) — 门禁为什么存在
- [尺寸棘轮与线上回读](./2026-08-18-ratchet-and-readback.md) — 棘轮的设计

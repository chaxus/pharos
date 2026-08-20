# 2026-08-17 · 把写下来的规矩变成能红的门禁

Status: implemented

## 问题

这个仓库的约定写得比大多数项目都细，但**一条都不是机器在管**：

- 没有 CI。83 次提交、线上跑着真实用户，`typecheck` / `lint` / `test` 全靠"记得在本地跑"。
- `AGENTS.md`（英文）和 `CLAUDE.md`（中文）讲同一件事，两个家，注定漂移；而 `CLAUDE.md` 里那些最值钱的实测结论（`query()` 只传四个选项、DeepSeek 兼容端点三个坑）其实在 `changelog/` 里**已经有一份**了，等于同一个事实有三个家。
- `README.md` / `README.zh-CN.md` 号称一对，实际中文已经少了两节（`The CLI is scriptable`、`Indexing this deployment`），没人发现。
- 「单文件不超过 ~500 行」写在约定里，`apps/cli/src/index.ts` 617 行、`web/store.ts` 521 行。
- `changelog/` 的状态写在正文里，已经烂了两处：多租户规划标着"尚未落地"时早就上线并部署了，GitHub 配对标着"讨论中"时 `agents login` 已经在跑。手写的目录索引每加一篇都要手动改。
- 5 个 lint 警告长期挂着。警告不阻断，就永远清不掉。

共同点是同一个：**规矩靠自觉，自觉会过期。**

## 决策

### 1. 决策记录：路径编码状态

`changelog/` → `notes/{lifecycle}/{class}/`，规则见 [notes/README.md](../../README.md)。状态由目录承载，`Status:` 行跟目录交叉校验，正文里不再写状态。手写索引删掉——目录树就是索引。

`postmortem/` 单列一层：只有它允许写故事。

### 2. 四个门禁，纯 Node 无依赖

| 脚本                     | 管什么                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `verify-notes.mjs`       | lifecycle/class 闭集、`Status:` 与目录一致、superseded 必须给理由、新记录必须写被否决的方案 |
| `verify-md-links.mjs`    | 每个相对链接指向的文件真的存在                                                              |
| `verify-doc-pairing.mjs` | 双语 README 的 git blob 哈希 + 结构签名（标题层级序列、代码块数）                           |
| `verify-file-size.mjs`   | ~500 行上限，测试豁免，超限要进 `EXCEPTIONS` 并写理由                                       |

写完立刻见效：`verify-md-links` 第一次运行就抓到三个我自己刚写错的链接，`verify-doc-pairing` 抓到中文 README 少的那两节。

### 3. CI

`.github/workflows/ci.yml` 分两个 job：`gates`（秒级，无需 workerd）和 `test`。实测确认过 relay 的 149 个测试**不依赖 `.dev.vars`**（绑定全写在 `vitest.config.ts` 里），所以 CI 不需要任何密钥。

### 4. 指令文件合一

`CLAUDE.md` 改成 `AGENTS.md` 的 symlink。`AGENTS.md` 吸收了原 `CLAUDE.md` 里**只在那儿有**的规矩（远程=本机的四选项契约、派活参数 vs 配置的判据、provider profile 的密钥边界、日志与 token 的权威副本在设备上），每条一到三行 + 链到拥有它的记录；实测数据留在记录里，不复述。

### 5. 拆文件与清警告

- `apps/cli/src/index.ts` 617 → 310 行，切出 `config.ts` / `daemon.ts` / `login.ts` / `tunnel.ts`。
- `web/store.ts` 521 → 387 行，切出 `auth-store.ts`（登录与配对跟 socket 只有 `connect()` 一个接触面）。
- 5 个警告清零，CI 用 `--deny-warnings`。

### 6. 给预览隧道补测试，并证明它会红

`TUNNEL_BODY_LIMIT` 此前零覆盖，而它正是一个真实事故的修复点。补的测试第一版**是假护栏**：负载写成 `TUNNEL_BODY_LIMIT + 1024`，上限一改负载跟着改，把上限调回出事时的 8 MB 依然全绿。改成固定 900 KB 之后，重新引入那个 bug → 2 个测试红，还原 → 绿。

## 被否决的方案

**门禁用 TypeScript + tsx 写。** 仓库其余部分是 TS strict，一致性上更好看。否决理由：根 `package.json` 没有 tsx，加它意味着多一个依赖和一次安装才能跑门禁，而门禁最该在最简单的环境里跑得起来（CI 的第一个 job、别人 fork 后的第一次 `pnpm check`）。`.mjs` 在 Node 22 上零安装直接跑。

**`CLAUDE.md` 保留成中文版，跟 `AGENTS.md` 做成双语对。** 中文阅读路径确实有价值。否决理由：agent 指令每个 session 都要读，两份就有两份的维护成本和漂移风险，而它们最值钱的部分（实测结论）本来就该在 `notes/` 里——那里是中文的。所以中文没丢，只是搬到了它该在的层。

**`changelog/` 名字保留，只在里面加子目录。** 改名要动 20 处引用。否决理由：`changelog` 这个名字本身就是错的——它自己的 README 第一句就在解释"不是 git log"。趁有链接门禁兜底的时候改，比以后改便宜。

**旧的 Rust / VPS 时期记录直接删。** 它们的结论全部作废了。否决理由：作废的是结论，不是**被否决的方案和否决理由**（全远程桌面、自建适配层、ntfy + Tailscale）——那些正是防止重走老路的东西。所以进 `superseded/` 而不是删除，每篇的 `Status:` 行写清楚被谁取代、为什么还留着。

**行数上限设成 600，让现状直接达标。** 否决理由：那是拿门槛去迁就代码。两个文件都有清晰的职责切口，拆完分别是 310 和 387 行，说明 500 这个数字本身没问题。

## 后果

- `pnpm check` 现在是一条命令跑完 typecheck + lint + 4 个门禁 + 202 个测试，CI 跑同一套。
- 代价是每次改双语 README 都要多一步 `verify-doc-pairing.mjs --write`；这是故意的，那一行哈希 diff 就是"我确认过两边一致"这个动作本身。
- `verify-doc-pairing` 只能证明**在这个内容上确认过**，证明不了两边真的说了同一件事。翻译质量仍然归 review。
- 仍然没做的：网页侧没有 DOM 测试环境，`auth-store.ts` 拆出来之后可以单测，但这次没建这套设施。
- `notes/implemented/feature/2026-08-09-shipped-multi-tenant.md` 里的真实域名和 GitHub ID 仍在。仓库现在是私有的，所以没泄漏；**公开前必须洗这一篇**，[notes/README.md](../../README.md#个人标识) 记了这条。

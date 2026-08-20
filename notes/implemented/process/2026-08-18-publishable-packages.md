# 2026-08-18 · 发布产物必须是 JavaScript：两个包一直发不出去

Status: implemented

`@alixex/agents-cli` 和 `@alixex/agents-protocol` 都发布不了，而且是**装上去就起不来**那种
发不了，不是"发布流程还没搭"。两个包都靠"Node >= 23 原生跑 .ts，所以不需要构建"这个前提，
这个前提对仓库内成立，对 `node_modules` 里的文件**恒不成立**。

## 30 秒版本

```
$ npm i alixex-agents-cli-0.1.0-beta.0.tgz && ./node_modules/.bin/agents version

Error [ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING]:
Stripping types is currently unsupported for files under node_modules
```

同一份源码在 checkout 里 `node bin/agents.js version` → `0.1.0-beta.0`，装进 `node_modules`
就死。Node 明确禁止对 `node_modules` 下的文件做类型剥离，实测**没有任何 flag 能解开**：

| 尝试                                      | 结果                            |
| ----------------------------------------- | ------------------------------- |
| `--experimental-strip-types`              | 同样报错                        |
| `NODE_OPTIONS=--experimental-strip-types` | 同样报错                        |
| `--experimental-transform-types`          | `bad option`，Node 26 无此 flag |

`packages/protocol` 是同一个病的另一种表现：tarball 里只有 `src/*.ts`，`exports` 直指
`./src/index.ts`。

## 为什么本地一个路径都碰不到它

这是**最值得记的一条**。这个包有四条运行路径，没有一条经过发布产物：

| 路径           | 实际执行的东西                                                         |
| -------------- | ---------------------------------------------------------------------- |
| `pnpm start`   | `tsx src/index.ts` — tsx 自己编译，绕过 Node 的限制                    |
| launchd 服务   | `node src/index.ts`，从 checkout 目录 — 不在 node_modules 下           |
| 单元测试       | 直接 `import` 模块 — 走 vitest 的转译                                  |
| **npm 安装后** | **`bin/agents.js` → `node_modules/.../src/index.ts` — 唯一会炸的那条** |

所以"本地全绿"从来没有对发布产物说过任何话。同一天早些时候修的 bin 路径错误
（[另一篇](./2026-08-18-format-gate-and-two-splits.md) §1）逃逸了九天，正是同一个原因——
修好之后包**仍然**装不起来，只是报错换了一个。这两个 bug 是同一个洞的两次出血。

## 改成什么样

- 两个包都加 `tsc -p tsconfig.build.json` 出 `dist/`，`prepack` 自动跑，`files` **只发
  `bin/` + `dist/`**。不再发 `src/`：正是"包里有源码"这件事让一个坏掉的包看起来像能装。
- `rewriteRelativeImportExtensions` 是让现有源码可发布的关键。本仓库的约定是相对导入带 `.ts`
  后缀，开着 `allowImportingTsExtensions` 时 tsc 拒绝 emit（TS5096）；这个开关把产物里的
  `./session.ts` 改写成 `./session.js`。
- `packages/protocol` 用 `publishConfig` 覆盖 `exports`：仓库内仍指向 `./src/index.ts`
  （每个消费方都自己编译它，改一行代码不必先构建），发布时换成 `./dist/index.js`。
  **实测确认 pnpm 会应用这个覆盖**，不是照文档假设的。
- `bin/agents.js` 的判据是**「`src/` 在不在」**，不是「`dist/` 在不在」。`files` 决定了
  src 只存在于 checkout、绝不存在于安装包，所以这个判断恰好等于"checkout 还是已安装"。
  反过来写（优先 dist）会让 checkout 里跑到上次构建的陈旧产物上——第一版就是这么写的，
  写完发现 `agents install` 也走这个入口，等于把陈旧产物送进后台服务。
- `daemon.ts` 的 plist 从 `node src/index.ts` 改成走 `bin/agents.js`。否则 npm 安装的用户
  执行 `agents install` 会装出一个开机即死的服务，而 launchd 的失败是最难看见的那种。

## 护栏：CI 现在真的装一遍

新增 `publishable` job：`pnpm pack` 两个包 → 用 **npm**（不是 pnpm，用户用的是 npm，而且
`zod` 这个 peer 依赖正是靠 npm 的自动安装行为兜住的）装进空目录 → 跑 `agents version`、
`agents help`、`agents status --json` 并断言退出码是 2 → 顺带断言 tarball 里没有 `src/`。

这是这个仓库[门禁哲学](./2026-08-17-repo-gates-and-notes-tree.md)的直接应用：**本地跑不到的
路径，必须让 CI 跑到**，否则"能不能发"就永远是一句没人验证过的话。

## 被否决的方案

- **把 `bin` 直接指向 `dist/index.js`，不做判断**：checkout 里 `node bin/agents.js` 会因为
  没构建而报一句"找不到模块"，而 `agents install` 现在也走这个入口，等于给仓库自己的开发
  循环加一个必做的构建步骤。判据本来就存在（src 在不在），用它比加一个步骤便宜。
- **保留发 `src/`，让用户自己装 tsx**：把本项目的构建问题变成每个用户的运行时依赖，
  而且 `tsx` 有 3MB 的 esbuild。发布包该是自足的。
- **改用 bundler（esbuild/rollup）打成单文件**：`tsc` 已经在依赖里、已经是唯一真源，
  多一个打包器就多一套配置和一层 sourcemap 问题。这个包没有体积诉求——它是个常驻守护进程。
- **把相对导入的 `.ts` 后缀全去掉**：那是 [AGENTS.md 里被强制的约定](../../../AGENTS.md)，
  为了发布而改全仓库的导入风格，是让尾巴摇狗。`rewriteRelativeImportExtensions` 正是为
  这个场景存在的。
- **等真要发布的那天再说**：这正是上一次的选择，代价是同一个洞出血两次。而且"发布"是个
  一次性动作，出问题时人在赶着发版，是最不该做设计决策的时刻。

## 相关

- [格式化门禁与两处拆分](./2026-08-18-format-gate-and-two-splits.md) §1 — bin 路径那次出血
- [全量依赖升级](./2026-08-18-dependency-upgrade.md) — `zod` peer 依赖的验证结论在这里收口
- [仓库门禁与 notes 树](./2026-08-17-repo-gates-and-notes-tree.md) — 门禁哲学

# 2026-11-11 · 派活必须先选 agent，无静默默认

Status: implemented

> 相关：[多 agent 与 provider](./2026-08-03-multi-agent-and-providers.md)、[noop 自治团队](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> ACP 对接形状参考 [yetone/magpie](https://github.com/yetone/magpie)（`codex-acp` / `claude-agent-acp` / `pi-acp` 等）。

## 做了什么

- 控制台「新目标」：**Agent 选择排第一**；未选不能派活（toast + 中继 `error`）。
- 线协议 / CLI：`task.new.harness` **必填**；缺省或空串设备拒绝开 session。
- 内置 `claude`（Agent SDK）仍可被选，但不再因「没选」而静默开跑。
- Fleet routines：未设 `dispatch.harness` 只记 journal，不开 session。
- 模板：[`templates/harnesses.example.json`](../../../templates/harnesses.example.json) 列出 magpie 同款 ACP adapter 启动方式，合并进本机 `config.json`。

Provider profile 仍只作用于内置 Claude；ACP harness 的模型由该 harness 自己的配置决定。

## 被否决的方案

| 方案                                        | 否决理由                                                            |
| ------------------------------------------- | ------------------------------------------------------------------- |
| 只有一个 harness 时自动锁上并跳过选择       | 「看起来只有一个」也会在加 Codex 后变成静默默认；与「先选再开」冲突 |
| 未选时回落 Claude Code                      | 正是用户要去掉的行为；账单与权限预期都会错                          |
| 把内置 Claude 也改成只走 `claude-agent-acp` | SDK 路径已有 gates / choice / resume；ACP 作为可选项保留，不逼迁移  |

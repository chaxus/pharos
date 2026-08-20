# 2026-08-19 · Stop 点了没反应：三个静默失败点叠在一起

Status: implemented

实机验证时报的："stop 按钮点击了没什么效果"。查下来不是一个 bug，是**同一条链路上三处各自静默**，
凑齐了"点了什么都不发生，也没有任何说明"。

## 一、中转：四条指令里唯一不报错的那条

浏览器发给设备的指令一共四条，三条在设备不在线时会回一个 `{t:'error'}`，网页弹提示：

```js
case 'task.new':      const cli = this.requireCli(ws, msg.deviceId); if (!cli) return;
case 'task.msg':      const cli = this.requireCli(ws, msg.deviceId); if (!cli) return;
case 'perm.decision': const cli = this.requireCli(ws, msg.deviceId); if (!cli) return;
case 'task.stop':     const cli = this.cliSocket(msg.deviceId); if (cli) …   // ← 静默
```

`task.stop` 用的是裸 `cliSocket()`。**不是设计，是漏掉了**——没有任何理由让"停止"比"派发"更沉默，
而它恰恰是人在着急时按的那个。已改成 `requireCli`。

## 二、设备：不在 map 里的会话直接 no-op

```js
await sessions.get(msg.sessionId)?.stop(); // 改之前
```

会话不在这个进程里，`?.` 就把整件事吞掉了。**最要命的场景是 CLI 重启**：中转那边会话还记着
`running`，设备的 `sessions` 是空的，于是页面永远转圈，而没有任何进程在跑那个 turn。
（掉线超过 `OFFLINE_GRACE_MS` 会被 alarm 判失败，但 CLI 快速重连时压根走不到那里。）

现在这种情况会发一条 `status: 'interrupted'`。这是**诚实的答案**：它在这台机器上确实没在跑，
而且人刚刚要求它停。

## 三、网页：Stop 按钮无条件渲染

已完成、已失败、从未开始的会话上都挂着一个 Stop。点下去必然什么都不会发生——不是 bug 触发，
是这个按钮本来就不该在那儿。现在只在 `working() !== null` 时渲染。

`'offline'` 这个态**故意保留按钮**：它指的是浏览器到中转的连接断了，此时点 Stop 会走到第一条,
拿到一句明确的错误，比按钮消失让人猜要好。

## 为什么三处都没被发现

三处都是"少做了一件事"，而不是"做错了一件事"。少发一个错误帧、少发一个状态事件、少一个渲染
条件——**没有任何一处会抛异常、进日志或让测试变红**。这跟同一天早些时候那个[半开连接](./2026-08-19-half-open-socket.md)
是同一类：机制做了一半，缺的那一半恰好是"告诉别人出事了"。

回归测试按同样的方式验过：把中转那处退回 `cliSocket`，`设备离线时回一条 error` 立刻变红。

## 被否决的方案

- **只修中转那一处。**用户报的现象确实由它主导。否决：另外两处会在别的场景独立复现同一个体验
  （CLI 重启后永远转圈、死会话上点 Stop），修一处只是把同一个 bug 挪到下一次。
- **设备侧对未知会话回一个 `error` 而不是 `interrupted`。**更"准确"。否决：对人没用。
  他要的是那个会话别再转了，而 `error` 会在信息流里留下一条像是任务失败的记录——它并没有失败，
  它只是没在跑。
- **Stop 按钮改成 disabled 而不是隐藏。**保留位置感。否决：disabled 的按钮不解释自己为什么灰,
  而这里"没有东西可停"本来就不需要一个控件来表达。
- **网页侧本地超时:发出去 N 秒没反应就自己标记停止。**否决：那是拿界面假装知道设备的状态。
  中转已经知道设备在不在了,让它说出来才是对的。

## 相关

- [半开连接](./2026-08-19-half-open-socket.md) — 同一天,同一类"机制只做了一半"

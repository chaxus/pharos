# 2026-08-19 · 设备一直显示"已连接"，而中转说它离线：半开连接

Status: implemented

上线后第一次实机验证就撞上：网页派任务，弹出 `device a0b34eb0-… is offline`，而同一时刻设备上
`agents status` 说连着、launchd 说 running、日志最后一行是 `Connected to …`。

**两边都没说谎。**中转那边确实没有这个设备的 socket；设备那边确实有一条 ESTABLISHED 的 TCP。
错的只有设备——它抓着一条**半开**的连接。

## 怎么定位到的

```
$ lsof -nP -p <node> -a -i
node  13455  …  TCP 198.18.0.1:62597->198.18.0.47:443 (ESTABLISHED)

$ dig +short agents.example.com
198.18.0.47

$ ps -ax | grep -i clash
/Applications/Clash Verge.app/…/verge-mihomo
```

`198.18.0.0/15` 是 RFC 2544 的保留段，也是 Clash **fake-IP** 池。设备连自己中转的每一个字节都走
本地隧道。隧道被重建（切节点、换订阅、TUN 重启）时，**本地那截 TCP 仍然 ESTABLISHED，上游已经没了**。

同一份日志里积累的 1341 次断连也是这么来的：870 次 `Client network socket disconnected before
secure TLS connection was established`、196 次 `getaddrinfo ENOTFOUND` —— 全是代理层症状，
一次都不是中转的问题。

## 根因：只保活，没探活

```js
// 修之前
heartbeat = setInterval(() => sock.ping(), 30_000);
```

注释写得很清楚："NATs and proxies drop idle sockets" —— **作者预料到了代理会掐连接**，所以加了 ping。
缺的是另一半：**没有任何东西检查 pong 有没有回来**。ping 写进一条死管子不报错、不触发 `close`、
不会走那套已经写好的退避重连。于是设备可以无限期地保持幽灵连接。

中转侧不需要改。`getWebSockets('cli:<id>')` 返回空，它对"这台设备不在线"的判断**始终是对的**——
它只是没有办法告诉设备这件事。

## 改成什么样

抽出 `heartbeat.ts`：ping 必须被应答，连续一轮没应答就 `terminate()`。`terminate()` 会触发
`close`，而退避重连本来就挂在那里——**这次加的是"发现"的能力，不是第二条恢复路径。**

检测窗口是一到两个间隔（30–60 秒），比能做到的慢。这是故意的：一次迟到的 pong 就把连接拆掉，
比多等三十秒更糟——重连要一个往返，而这东西跑在笔记本的 wifi 上。

为什么单独开一个文件：原来这段逻辑埋在 `index.ts` 的连接闭包里，而 `index.ts` **顶层就会读配置
并连线**，测试根本 import 不了。这正是它从来没有测试、也就一直没人发现缺一半的原因。抽出来之后
`heartbeat.test.ts` 用假 socket + 假定时器把每条不变量都钉住了，**并且验证过：把实现退回旧行为，
其中两条立刻变红。**

## 被否决的方案

- **让中转主动发 `{t:'ping'}` 并清扫不回应的 CLI。**协议里 `pong` 分支早就存在（`case 'pong': break`），
  看起来只差发送端。否决：中转的判断本来就是对的，它不缺信息；而且这会让 DO 为每台设备定期醒来，
  烧的是这个项目最稀缺的配额，去解决一个设备自己就能发现的问题。
- **缩短 ping 间隔到 5 秒，靠更快撞上错误。**并不能解决问题——写进死管子的 ping 无论多频繁都不报错。
  只会更快地什么都没发现。
- **依赖 TCP keepalive。**默认要两小时才开始探测，而且被代理终结在本地那一截上，探的是代理不是对端。
- **让用户给 `agents.example.com` 配直连规则就完事。**能缓解这一台机器，但这是**代码缺陷**：
  任何人在任何不稳定网络后面都会撞上，而且撞上时没有任何征兆。配置绕过不能代替探活。
  （那条规则仍然值得配，两件事不互斥。）

## 相关

- [通信方案对比](../architecture/2026-08-09-communication-transport.md) — 为什么是 WebSocket

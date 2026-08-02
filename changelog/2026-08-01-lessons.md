# 0002 — 技术踩坑与经验

按"坑 → 现象 → 结论"记录，均为通用经验。

## Rust / serde

- **`rename_all` vs `rename_all_fields`（花了最多调试时间）**：在 enum 上加 `#[serde(rename_all = "camelCase")]` 只会重命名**变体名**，**不会**重命名变体里的**字段**。字段要 camelCase 得用 `#[serde(rename_all_fields = "camelCase")]`。否则 `device_id` 对不上 JSON 的 `deviceId`，`agent.hello` 反序列化失败 → 设备注册不上、设备列表空。
- **内部标签(internally-tagged)枚举的 unit 变体 + 多余字段**：`{"t":"web.hello","token":...,"v":1}` 用 unit 变体 `Hello` 可能反序列化失败；改成 struct 变体（哪怕字段用不上，`#[serde(default)]`）更稳。
- 发布构建：`opt-level=3 + lto + strip + codegen-units=1 + panic=abort` → 静态二进制 ~900KB。

## Cloudflare

- **cloudflared 登录证书是单 zone 作用域**：`cloudflared tunnel login` 选错域名 zone，`route dns sub.otherdomain.com` 会在授权 zone 下建出 `sub.otherdomain.com.授权域` 这种畸形记录。换域名要重新 login 选对 zone（会覆盖 cert.pem，先备份）。
- **Durable Objects + WebSocket Hibernation**：hibernate 会清空内存，`this.xxx` 的 Map/Set **活不过 hibernation**；状态得存在每条连接的 `serializeAttachment`/`deserializeAttachment` 上，角色用 tag 判定。且 hibernation 下 `other === ws` 引用比较不可靠。复杂度偏高——最终改用普通 WS 服务(Rust)绕开。
- DO 历史上需 Workers Paid($5/月)。但中转只是个公网碰头点，任意 VPS/免费 PaaS 都行，不必锁 CF。

## ttyd

- 协议：`GET /token` 拿 token → `WS /ws` 子协议 `tty` → 首帧发 JSON `{AuthToken,columns,rows}`（无前缀）→ 之后客户端帧首字节 `'0'`=输入 `'1'`=resize；服务端帧首字节 `'0'`=输出 `'1'`=标题 `'2'`=偏好。
- 交互终端必须 `-W`（默认只读）。
- `-i lo0` 只绑回环；`-I <file>` 可换自定义前端。
- 启动到真正 listen 有几秒延迟，`curl` 太早会拿到 `000`（不是没起来，是还没 listen）。
- 会话持久：ttyd 里跑 `tmux new-session -A -s main`，熄屏/断线时会话在机器上继续挂着，重连自动 attach 回原样。
- **首帧尺寸只有一次机会**：`{AuthToken,columns,rows}` 首帧定下的尺寸，之后只能靠 `'1'` resize 帧改。
  首帧发错尺寸 → tmux 一直按错的排版画，直到有人手动缩放窗口。见下面的竞态。

## 异步竞态：`pty.open` 与 `pty.resize` 的顺序（真实 bug，端到端跑通时抓到）

- **现象**：网页打开终端，首屏排版错乱——提示符不见、tmux 状态栏重影且被截断、
  17 行的 xterm 里画着 24 行的内容。**手动缩放一次浏览器窗口就恢复正常**（这是最大的线索：
  说明链路是通的，只有"第一次"不对）。
- **根因**：两侧的时序对不上。
  - 网页侧 `openPty()` 只能先发一个**占位尺寸**（80×24），因为那时 xterm 还没挂到 DOM、
    fit 不出真实行列数；紧接着（**同一个 tick 内**）`mountTerminal` 里 fit 完就发真实尺寸的 `pty.resize`。
  - agent 侧 `openPty()` 要先 `await fetch(ttyd /token)` 才建连接，**`ptys.set(sid, ws)` 在 await 之后**。
  - 于是 resize 到达时 `ptys` 里还没有这个 sid，`ptys.get(sid)?.send(...)` 的**可选链把它静默吞了**，
    ttyd 永远停在占位的 80×24。
- **修复**：尺寸单独存一份 `sizes: Map<sid, {cols,rows}>`，与连接生命周期解耦——
  任何时候来的 resize 都先写进去，连接 open 时用**最新值**发首帧。
- **两条通用结论**：
  1. **`?.` 会把"还没准备好"和"不存在"混为一谈**，两者都被静默吞掉。
     在有异步初始化的路径上，可选链是 bug 的温床——要么显式排队，要么至少 log 一行。
  2. **`ws.send()` 在 CONNECTING 状态会抛异常**（不是排队也不是丢弃）。
     统一走一个 `readyState === OPEN` 的小包装，别裸调。
- **元教训**：这个 bug 单测抓不到（23 项测试全绿），因为它是**跨进程时序**问题。
  它只在真的把 ttyd + agent + 中转 + 浏览器串起来跑一次时才现形。
  → **"跑通一次"不是仪式，是一类 bug 唯一的捕捉手段。**

## 本地联调 / 进程卫生

- **残留后台进程是最大干扰源**：`tsx` 跑的 agent 进程 argv 是 `src/index.ts`（无 `agent/` 前缀），`pkill -f "agent/src/index.ts"` **杀不掉**。要按 tsx 路径杀：`pkill -f "…/node_modules/.pnpm/tsx"`。一次遗留了 7 个 agent 进程互相顶替，导致"连上就断"的假象，排查半天。
- macOS **没有 `timeout` 命令**（脚本里的超时改用程序自带 setTimeout）。
- 端口占用：`lsof -tiTCP:<port> | xargs kill -9`；换实现测试前务必先清端口和残留进程，否则健康检查会打到旧进程、结果自相矛盾。

## 安全 / 开源卫生

- 仓库零密钥：`.env`、`.env.*`、`*.local.*`、`.dev.vars` 一律 gitignore；`.env.example` 只放占位符；文档不出现真实域名/路径/令牌/邮箱。
- 远程 shell = 高危入口：两侧都鉴权，每设备独立可吊销令牌，网页侧叠身份门禁；分享给他人时 agent 以受限用户/容器运行。

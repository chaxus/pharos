# 附录：单机备选方案（ttyd + Cloudflare Tunnel + Access）

> 状态：**备选/历史**。主线已转向中央中转架构（见 [README](../README.md)）。
> 自己用几台机器时，更省事的是 **Tailscale 内网**（不用域名、不用隧道、不用 Access）——
> 见 [docs/getting-started.md](./getting-started.md) 与 [changelog/2026-08-01-positioning-and-competitive-review](../changelog/2026-08-01-positioning-and-competitive-review.md)。
> 本文仍有价值的部分：**Cloudflare Tunnel 的完整配法**——需要把 dev server 或某个端口
> 开到公网（比如手机上看前端页面）时可以照抄。
> 本文所有域名、ID、邮箱、路径均为**占位符**，请替换为你自己的值。**不要把真实密钥/令牌写进仓库。**

适用场景：只想把**一台**机器的终端安全地开到浏览器、且不介意每台机器各配一个子域。若要"一个网页管理多台设备、加设备不用新域名"，用主线的中转方案。

## 架构：双平面鉴权，Cloudflare 边缘是唯一汇合点

不是"手机把 token 递给电脑"的点对点握手，而是**两侧各自向 Cloudflare 证明身份**，缺一不可：

| 侧          | 凭证                                | 决定什么                  |
| ----------- | ----------------------------------- | ------------------------- |
| 电脑 → CF   | 隧道凭证 `<TUNNEL_ID>.json`（长效） | 哪台机器能当这个 hostname |
| 浏览器 → CF | Access 会话 cookie（时长可配）      | 谁能访问这个 hostname     |

匹配失败：没过 Access → 边缘挡住；过了 Access 但隧道没跑 → 502。

## 费用：$0

- Cloudflare Tunnel：免费。
- Cloudflare Access（Zero Trust 免费版）：免费，含 50 个**用户席位**（≠ 设备数，见下）。
- 自有域名 + 流量：无额外费用。

## 时效 / 登录频率

- **电脑侧**：一次性设置，`cloudflared` 装成开机自启服务，长期在线，**无需每天登录**。
- **浏览器侧**：Access 会话到期才重登。Session Duration 可设 **15 分钟 ~ 1 个月**（默认 24h）。终端是高危入口，建议 **≤ 1 周 + TOTP/passkey**，并可在后台一键吊销全部会话。

## 额度：50 = 人，不是设备

| 轴          | 免费额度           | 数的是什么             |
| ----------- | ------------------ | ---------------------- |
| Access 用户 | 50                 | 身份（邮箱）——谁能登录 |
| 隧道 / 设备 | 这个规模基本无上限 | 机器——一机一隧道一子域 |

加一台机器 ≠ 消耗一个用户席位。省事做法：建一个覆盖 `*.<YOUR_DOMAIN>` 的通配 Access 应用 + 一条「只放行你的邮箱」策略，管住所有机器。真正的成本不是数量，而是**每加一台仍要手动配隧道 + 子域**——这也是主线转向中转的动因。

## 落地步骤（占位符替换为你自己的值）

1. 装依赖：`brew install ttyd cloudflared tmux`。
2. 起 ttyd 绑回环 + tmux 持久会话 + basic-auth 兜底（密码用强随机串，**不要提交**）：
   `ttyd -p 7681 -i lo0 -W -c <USER>:<STRONG_RANDOM_PASSWORD> tmux new-session -A -s main`
3. `cloudflared tunnel login` → 浏览器授权，选中你的域名 zone（证书是单 zone 作用域）。
4. `cloudflared tunnel create <TUNNEL_NAME>` → 得到 `<TUNNEL_ID>.json`（**机密，勿提交**）。
5. 写 `~/.cloudflared/config.yml`：`tunnel: <TUNNEL_ID>` + `credentials-file:` + `ingress: <SUBDOMAIN>.<YOUR_DOMAIN> → http://127.0.0.1:7681`，末尾 `service: http_status:404`。
6. `cloudflared tunnel route dns <TUNNEL_NAME> <SUBDOMAIN>.<YOUR_DOMAIN>`。
7. 持久化：给 ttyd 与 cloudflared 各写一个用户级 LaunchAgent（`RunAtLoad`+`KeepAlive`）。含密码的 plist `chmod 600`。
8. Zero Trust 后台：给该 hostname 建 Access 应用 + 策略，Include Emails 只放行 `<YOUR_EMAIL>`，Session ≤ 1 周，加 TOTP。

> 步骤 3、8 需人工在浏览器操作；其余可脚本化。
> 上线顺序：先 basic-auth 兜底再暴露，Access 尽快补上作为外层主门。

## 断线恢复（tmux）

浏览器熄屏/挂起会断连（移动网页固有）。shell 跑在 tmux 里：断开时会话在电脑上继续挂着，重连 `tmux new-session -A -s main` 自动 attach 回原样。附带好处：可发长任务→熄屏→回来看结果。

## 纵深防御清单

- Access 策略精确到白名单邮箱 + 第二因素（TOTP/passkey）。
- Access Session Duration 不拉满（终端 ≤ 1 周）。
- ttyd 只绑 `127.0.0.1` + basic-auth 兜底（Access 配歪时的第二层）。
- 定期巡检连接器/会话，异常一键吊销。
- **密钥卫生**：隧道凭证、密码、令牌一律走本机文件 / 环境变量 / `wrangler secret`，`.env` 与 `*.local.*` 进 `.gitignore`，永不提交。

## 多人使用

网页登录用身份源（邮箱 OTP / SSO），**不是 CF 账号**——把邮箱加进 Access 白名单即可。少数人各自 DIY（各自域名 + Access）最安全，没人在别人的信任链里。做成"别人自助注册"的服务则是另一个量级（要控制面、成本悬崖、以及"远程 shell 服务商"的重大安全责任），属另立项目。

# 2026-08-01 · 部署形态与身份服务选型（P2b 前置决策）

Status: superseded — 身份最终落在跨项目共享的身份服务上，见 [GitHub 登录与 CLI 配对](../../implemented/feature/2026-08-09-github-login-cli-pairing.md)；此处保留的是 IdP 选型的比较过程。

> 本篇记录"agents 的登录怎么做、部署在哪、身份服务用什么"的完整决策链与踩坑。
> 仓库遵守零个人标识：下文域名一律用 `auth.example.com` / `term.example.com` / `api.example.com` 占位，真实值只进各自 VPS 的配置。

## 1. 拓扑：确定为「跨域」

- 网站（静态，如 `term.example.com`）与 **接口/WS（在某云 VPS）** 是**不同 host** → 跨域。
- 后果：身份**不能**用"同源 + CF Access 注入头"那套（那要求同源）。改用**跨域 SPA + API 标准做法**：
  - 网页登录 → 后端签发/或 IdP 签发 **JWT** → 浏览器存着。
  - 连 **WS 用 `?token=`**（浏览器给 WebSocket **设不了自定义 header**，只能走查询串）；调 **API 用 `Authorization: Bearer`**。
  - 中转验签得身份。
- 中转需加 **CORS** 放行网站源（用 Bearer 非 cookie → 不需 `allow_credentials`）。

## 2. 登录方式的演进（四步收敛）

1. **中转内自做 OAuth**（GitHub/Google）——最省，但只服务 agents。
2. **通用化**：别把回调锁死在一个网站 → **回调落中转、注册一次** + `WEB_ORIGINS` 源白名单，中转登录后按白名单跳回发起的网站。加新前端只改中转白名单、不碰 OAuth 应用（GitHub OAuth App 只准填 1 个回调，这点尤其重要）。
3. **独立 IdP**：想要一套登录给所有项目复用 → 放一个 `auth.example.com`。
4. **选型落地**：见下（Logto vs Dex vs 中转内做）。

## 3. 身份服务选型：为什么不用 Logto、改用 Dex

- **Logto = 完整身份"产品"**（OIDC 全协议 + 几十种连接器 + MFA/passkey + 组织/RBAC + 管理控制台 + 登录界面两个前端 + Node 运行时 + **必须 Postgres**）。内存 **~300MB + PG ~150MB**。对"≤20 个熟人、一个应用"而言，95% 功能用不到。
- **512MB VPS 塞不下 Logto+Postgres**（加系统直接 OOM）。这是硬约束。
- **Dex = 最小 OIDC broker**（Go，**~20-30MB**，SQLite 即可、不用 PG）：只做两件核心事——**① 把登录转发给 GitHub/Google 后签发 JWT ② 暴露 JWKS 让各应用验签**。砍掉所有"产品"部分。**能塞进 512MB**。
- **关键洞察**：真正的"验证/签发"极小（~20MB），Logto 的重量全在产品功能上。所以"做一个只有这两个功能的通用服务"——**Dex 就是它，已经现成、审计过、维护中，不用自己写**（自己写中心化 IdP = 所有应用的共用信任根 + redirect 开放重定向/state-CSRF/密钥轮换等安全高危点，不划算）。
- **兜底方案**：若只服务 agents、暂不复用 → 直接**中转内做 GitHub 登录**（~20MB，最省）。
- **不锁死**：把中转设计成**验一个「可配置的 issuer」** → 现在可以简单起步（中转内做 / 或 Dex），将来要 Logto/别的 IdP 只改 issuer 配置，**零重写**。

标准 OIDC 的好处：中转的验证代码对 **Dex 和 Logto 完全一致**。

## 4. 职责划分（用 IdP 后 agents 大幅简化）

- **IdP（Dex）**：认证 + "谁能进"（在 IdP 里 provision ≤20 用户 = 白名单）。
- **中转 = 资源服务器**：只**验 token**（RS256 签名 via JWKS + `iss` + `aud` + `exp`），身份 = **`sub`**（IdP 稳定用户 id），管理员 = token 的 **`scope`** 含某权限。
- agents **砍掉**：自签 JWT、管理员密码登录、bcrypt、白名单表（IdP 是门）、中转内 OAuth 端点。→ **上一篇 2026-08-01-auth-cross-origin 的 HS256+管理员密码就此作废**（本地开发保留 `TETHER_DEV_USER` 免登录）。
- agents **保留**：设备归属（键改用 `sub`）、20 并发槽、按用户隔离路由。
- **设备自助**：登录用户自己建属于自己的设备令牌（受配额），不用管理员代劳。
- **email 不在 access token 里**（OIDC 规范如此）→ 归属键用 `sub`；要显示名再加 custom claim。

## 5. 性能：IdP 不在热路径

- 中转**启动时拉一次 JWKS 缓存住**，之后每个请求都是**本地 RS256 验签** → **终端 WS 流量根本不碰 IdP**。
- IdP 只在**登录那一下**工作；登录后用户拿 JWT（有效数天），不再回来。
- 所以终端体验只由中转决定，**和 IdP 无关**。IdP 的成本是**内存**（Logto ~500MB / Dex ~25MB），不是延迟。
- 带宽：终端是文本 + CF 前面挡着，20 个重度用户 ≈ **40GB/月**，在任何 VPS 的 TB 级额度里是零头 = **$0**。

## 6. VPS 现状与「wall 共存」

- 目标机：**512MB / 2 vCPU / 20GB**，可能同机跑 **wall（Hysteria2）**。
- **512MB 塞不下 Logto**；**塞得下 Dex 版**：Dex ~25 + 中转 ~20 + Caddy ~30 + 系统 ~150 ≈ **~230MB**。
- **wall 共存不冲突**：
  - **端口**：Hysteria2 走 **UDP**，Caddy 走 **TCP/443** → UDP:443 与 TCP:443 是独立套接字，**共存**。只需确认 wall 没占 **TCP 443/80**。
  - **IP 不暴露**：CF **橙云代理**开着时 DNS 返回 CF 的 IP，源站真实 IP 被藏 → 加 web 子域**不泄露 wall 落地 IP**。
  - **隔离**：Dex/中转**绑 127.0.0.1**，只 Caddy 对外；防火墙**只新增** 443/(80)，wall 端口/配置一字不改。
- 512MB 稳妥起见**加 1GB swap** 当缓冲防偶发 OOM。

## 7. VPS 性价比横评（2026，约数，以官网为准）

| provider                      | 免费/价                 | 亮点                                        | 坑                                            |
| ----------------------------- | ----------------------- | ------------------------------------------- | --------------------------------------------- |
| Oracle Cloud 永久免费         | ARM 最高 4vCPU/24GB，$0 | 免费给这么多                                | **注册风控极难**（见 §8）；home region 永久锁 |
| Hetzner                       | CAX11 4GB ARM ~€3.8     | 价/性能天花板                               | 欧洲/新加坡，中国延迟一般                     |
| Vultr / DigitalOcean / Linode | 1GB ~$5/mo              | 东京/首尔延迟好、省心秒开                   | 不是最便宜                                    |
| Contabo                       | 8GB ~$6/mo              | 每块钱内存最多                              | 超售、网络/IO 波动                            |
| RackNerd                      | ~$10-25/年              | 超便宜年付、适合小常驻                      | 促销为主                                      |
| 搬瓦工                        | ~$50/年起               | CN2 回国线路好（跑 wall）                   | 贵、量小                                      |
| **GCP 永久免费 e2-micro**     | **1GB，仅美区，$0**     | **唯一真·永久免费大厂**，签注册比 Oracle 顺 | 美国机房延迟高（Dex+中转在 CF 后可接受）      |
| Azure                         | B1s 仅免费 12 个月      | —                                           | 长期服务不划算，跳过                          |
| 阿里云国际                    | 首年便宜、港/新机房     | 亚洲延迟好                                  | 非永久免费、续费涨价                          |

## 8. Oracle 注册踩坑（"an error occurred while creating your account"）

官方列三因（信息不全 / 隐藏位置身份 / 多账号），实际最常见：

- **注册时开着 VPN/代理 → 被判 "masking location/identity"**（头号杀手，翻墙用户高发）。**全程关代理**。
- **信息必须四项对齐**：选的**国家** = 信用卡**发卡国** = 电话**区号国** = **IP 归属地**。任一错位即拦。
- **卡**：银联/虚拟卡/预付卡常被拒 → 用 **Visa/MC 信用卡**，发卡国 = 账号国。
- **多账号残留**：同卡/邮箱/电话在别的 Oracle 账号用过即被拦 → **新邮箱 + 无痕窗口**。
- **home region 鸡生蛋**：注册时就要盲选、且永久锁、免费 ARM 只在这个区、又要账号建好才能试容量。→ **升 PAYG（仍 $0）可让热门区也开出 ARM**，把盲选风险填掉；否则挑冷门区对冲。
- **抢 ARM 技巧**：升 PAYG → 先要小规格(1 OCPU/6GB) → 各 AD 都试 → 重试脚本（容量一阵阵放）。

**结论**：本项目最终**放弃 Oracle**（注册反复被风控拦），改走 GCP 永久免费。

## 9. 选定路径：GCP 永久免费 e2-micro（含建实例实测踩坑）

- **建实例四要素**（错一个就变收费）：
  - 机型 **e2-micro**（1GB）。❌ 实测默认给的是 **e2-standard-2（8GB，$49/月）**，必须手动改成 e2-micro。
  - 启动盘 **Standard persistent disk**、**≤30GB**。❌ 默认给的是 **balanced（$1/月）**，要在 Boot disk → Change 里改成 Standard。
  - 区域 **us-west1 / us-central1 / us-east1**（免费只在这三个区）。
  - 勾 **Allow HTTP + Allow HTTPS**（否则 443 进不来）。
- **⚠️ 估价页的坑**：创建页 **Monthly estimate 显示按需原价、不减免费额度** → e2-micro 永远显示 **~$6**，**在这个页面调不到 $0**。实际账单里会有 "free tier discount" 抵成 **$0**。别被 $6 吓到、也别为了页面显示 0 去乱改。（磁盘改对后那行会直接显示 $0.00，可作对照。）
- **外网 IP 固定**：默认临时 IP、Stop/Start 会变 → **Reserve static**（挂运行实例上免费）；**Reset（硬重启）保留 IP，Stop 才释放**。
- **账单核对**：Billing → Reports/Overview 看，用量有**几小时延迟**；试用期先扣 $300 credit，试用后升正式账号但守免费额度 = $0。设 **$1 预算告警**当哨兵。**别设 Snapshot schedule**（快照存储另收费）。
- **1GB 内存**：idle ~315MB，剩 ~637MB；Dex+中转+Caddy ~75MB 够。仍**加 1GB swap** 保险。

## 10. ⚠️ 带宽/egress 计费模型：按量云别跑重流量服务（VPN/wall）

**最贵的一课**：不同云的流量计费模型天差地别，选错能差几十上百刀。

- **按量 egress 云（GCP/AWS EC2 等）**：**入站免费、出站按 GB 收费**。GCP 永久免费只含**北美出站 1GB/月**，且**出站到中国是"高价区" ~$0.2+/GB**（中国/澳洲比别处贵）。
- **含流量套餐 VPS（AWS Lightsail、多数 VPS）**：**固定价内含 ~1-2TB/月**，超了才另计。
- **判据**：
  - **轻流量服务**（中转 = 终端文本，几十 MB/月）→ 放**按量云**没事，$0。
  - **重流量服务**（**wall/VPN**：把网页/视频批量转发给中国用户 = 全是"出站到中国"）→ **绝不能放 GCP 这种按量云**。轻用 50GB≈$11、带视频 200GB≈$46、重度上百刀，**$300 credit 被快速烧光**，试用后真金白银扣。→ 必须放**含流量套餐的 VPS（Lightsail）**。
- **本项目落地**：**agents 放 GCP 免费 e2-micro，wall 继续留 AWS Lightsail**，两台分开、互不影响。
- **DDoS 与 egress 费**：按量云默认**无硬性花费上限**，被打理论上会产生 egress 费。但：①**入站洪水免费**，费用只来自服务器的**响应 egress**，且 e2-micro 带宽有限、吐不猛。②主防线 **Cloudflare 橙云代理**（免费含不限量 DDoS 防护，在边缘吸收攻击、隐藏源站 IP → 洪水到不了机器、不产生 egress）。③补刀：**GCP 防火墙只放行 Cloudflare IP 段**，绕过 CF 直打源站的流量在防火墙被丢（入站、免费、不回包）。④$1 预算告警是**报警非熔断**（滞后、不自动停）；要真熔断得配 预算告警→Pub/Sub→Cloud Function 关结算。→ **证书跑通后尽快切橙云 + 防火墙锁 CF**，DDoS 费风险基本归零。

## 11. 运维踩坑（GCP）

- **sudo 免密掉了/报 sudo insults**：GCP 浏览器 SSH 的用户本应在 `google-sudoers` 组、NOPASSWD。若 sudo 缓存过期后重新认证失败（会打印 sudo 的"毒舌彩蛋"如 HAL 台词 "I'm afraid I can't do that" = 密码认证失败），**从控制台 Reset 硬重启**，开机时 guest agent 会重配免密 sudo。别用 `sudo reboot`（sudo 正坏着）。
- swap 写 `/etc/fstab` 那步若 sudo 失败会漏掉 → swap 当次生效但重启丢；修好 sudo 后补写 fstab。

## 12. 部署形态（一台机）

```
Cloudflare(域名区, 橙云代理, SSL Full strict)
   ├─ auth.example.com → VPS → Caddy → 127.0.0.1:5556 (Dex)
   └─ term.example.com → VPS → Caddy → 127.0.0.1:8787 (中转, WS)
证书：Caddy 的 cloudflare-dns 插件走 DNS-01 自动签（或 CF Origin Cert）
GitHub OAuth App 回调：https://auth.example.com/callback（注册一次，各应用复用 Dex）
中转 env：OIDC_ISSUER=https://auth.example.com/oidc, OIDC_AUDIENCE=..., ADMIN_SCOPE=...
网页前端：CF Pages（免费、不占 VPS）或中转在 term.example.com 根路径顺带托管
```

## 11. 下一步

- 落地文件：`Caddyfile` + `dex-config.yaml`（GitHub 连接器 + agents 静态 client）+ Dex/中转 systemd + 加 swap + 防火墙/iptables 开端口。
- 中转代码：把身份改成**验外部 OIDC（RS256 + JWKS + iss/aud/exp，config 驱动 issuer/audience/admin-scope）**，用 mock RSA 密钥 + 本地 JWKS 自测（不依赖 IdP 在线）。
- 设备归属键 `sub`；设备自助端点；admin 看 `scope`。

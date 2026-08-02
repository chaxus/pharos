# 部署进度快照 / 恢复清单

> 📖 **要照着做部署，请看 [getting-started.md](./getting-started.md)** —— 那里是整理好的操作步骤
> （路线 A 自用 / 路线 B 公开）。本文件是**作者的部署日志**，记"做到哪了"，不是使用指南。
>
> ⚠️ **动手前先读 [changelog/2026-08-01-positioning-and-competitive-review](../changelog/2026-08-01-positioning-and-competitive-review.md)。**
> 定位在 2026-08 复盘后收窄了，**本文件的阶段 3-5（Dex、GitHub OAuth、橙云、防火墙锁 CF）
> 在「自用」路线下可以整个跳过** —— 自己用几台自己的机器时，Tailscale 内网 + 预共享密钥就够，
> 不需要 IdP。这一整套只在**公开发布给别人用**时才必要。照着下面做之前先确认走哪条路线，
> 否则可能白搭几天。

> 单人自托管 → 多用户服务的**部署过程**记录，随时可中断/恢复。
> 决策背景见 `changelog/` 下 2026-08-01 的 multi-tenant、auth-cross-origin、deployment-and-idp 三篇；本文件只记"做到哪了 / 下一步做什么"。
> 仓库遵守零个人标识：域名用 `auth.example.com`（Dex）/ `term.example.com`（中转）占位；真实域名/IP/凭据只在部署机与作者的私有笔记里。

## 0. 目标架构（一句话）

一台小云 VPS 上：**Caddy(443 反代) + Dex(IdP,127.0.0.1:5556) + tether 中转(WS,127.0.0.1:8787)**。
Cloudflare 在前（先灰云跑证书、后切橙云防 DDoS）。网页用 Dex(转发 GitHub)登录拿 JWT，连 `wss://term.example.com` 带 `?token=`，中转拉 Dex 的 JWKS 验签。**wall/VPN 不放这台**（按量 egress 贵），留在含流量套餐的机器。

```
浏览器 ──登录──▶ auth.example.com (Caddy→Dex→GitHub) ──签 JWT──┐
   │                                                          ▼
   └──wss ?token=──▶ term.example.com (Caddy→中转) ──验 JWKS──┘  设备 agent ──DEVICE_TOKEN──▶ 中转
```

## 1. 代码状态（仓库）

> ⚠️ 本表的 ✅ 一律指 **代码写完并有测试覆盖**，不是"决策做完"。2026-08-01-deployment-and-idp 之前这两者混过一次，
> 导致状态表比实际乐观了整整一个版本（复盘见 changelog/2026-08-01-oidc-rework §1）。

| 部件                | 状态 | 说明                                                                                                                                                                                                                                                    |
| ------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/protocol` | ✅   | web 身份在 WS 握手的 `?token=` 上定；agent.hello 带 DEVICE_TOKEN                                                                                                                                                                                        |
| `apps/agent`        | ✅   | 用 `DEVICE_TOKEN` 连接                                                                                                                                                                                                                                  |
| `apps/relay-rs`     | ✅   | **OIDC 返工已完成**：`src/oidc.rs` RS256 + JWKS 缓存 + iss/aud/exp；身份键 `sub`；白名单表删除（IdP 是门，TOFU 建档 + `MAX_USERS` 配额）；管理员 = `ADMIN_SUBS` allowlist；设备自助 `/devices`。config 驱动 `OIDC_ISSUER/OIDC_AUDIENCE/OIDC_JWKS_URL`。 |
| `apps/web`          | ✅   | **PKCE 登录已实现**（`lib/auth.ts`，用 id_token 当凭据）；config 改跨域（`VITE_RELAY_URL` + `VITE_OIDC_*`）；WS 带 `?token=`、API 带 Bearer；网页内可自助生成/吊销设备令牌。                                                                            |
| 测试                | ✅   | `cd apps/relay-rs && cargo test` — 23 项（鉴权矩阵 11 + 隔离/配额/admin 12），自带 mock IdP                                                                                                                                                             |
| docs / changelog    | ✅   | multi-tenant 多租户、auth-cross-origin 跨域鉴权、deployment-and-idp 部署与 IdP 选型、oidc-rework OIDC 返工（均 2026-08-01）                                                                                                                             |

**代码侧不再有阻塞项**，剩下的全是部署（§2 起）。

## 2. 基础设施状态（部署机）

**机器**：某大厂免费小实例（1GB/2vCPU/30GB，Ubuntu 26.04 LTS），静态外网 IP 已保留，勾了 HTTP/HTTPS。**wall 不在这台**（在另一台含流量套餐的机器）。

| 步骤                               | 状态        | 备注                                                                                         |
| ---------------------------------- | ----------- | -------------------------------------------------------------------------------------------- |
| swap 1GB                           | ⏳ **半成** | 当前生效，但**没写进 `/etc/fstab`（sudo 当时失败）→ 重启会丢**。要补写。                     |
| Cloudflare DNS                     | ✅          | `auth`/`term` 两条 A 记录 → VM IP，**当前灰云(DNS only)**（为让 Caddy 签证书）               |
| Caddy                              | ✅          | v2.11.4，装好在跑；**当前 Caddyfile 是占位版**（两个域名都 `respond "…ok"`），证书已自动签好 |
| Docker                             | ✅          | 装好、开机自启（Dex 用 Docker 跑，因官方无 linux 二进制发布）                                |
| GitHub OAuth App                   | ✅          | 已建，回调 `https://auth.example.com/callback`，client id 有了、secret 作者留存              |
| **Dex**                            | ☐ **未起**  | 卡在 `docker pull`（sudo 老毛病）。配置未写、容器未跑                                        |
| tether 中转部署                    | ☐           | 未开始（要先 OIDC 返工 + 编译 linux 二进制）                                                 |
| 切橙云 + Origin 证书 + 防火墙锁 CF | ☐           | 证书通后做，拿 DDoS 防护                                                                     |
| 网页前端托管                       | ☐           | CF Pages 或中转顺带托管，未定                                                                |

## 3. ⚠️ 恢复时的第一件事：修死 sudo

部署机 sudo 缓存过期后重新认证会失败（报 sudo insults / HAL 台词），反复打断。**一次性修法**：

1. 云控制台 **Reset** 硬重启（拿到 sudo 能用的窗口）。
2. 进去**立刻**跑：
   ```bash
   echo "$(whoami) ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/99-nopasswd
   sudo chmod 440 /etc/sudoers.d/99-nopasswd
   sudo -k && sudo id      # 应直接出 root、不问密码
   ```
3. 顺手补 swap 持久化（上次漏了）：
   ```bash
   grep -q swapfile /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```

## 4. 剩余步骤（按顺序）

### 阶段 3（收尾 Dex）

1. `sudo docker pull ghcr.io/dexidp/dex:latest`
2. 写 `/etc/dex/config.yaml`（issuer=`https://auth.example.com`、`web.http: 0.0.0.0:5556`、sqlite 存储、github 连接器填 client id/secret、staticClient `tether-web` public + redirectURIs）；`chmod 644` 配置、`chmod 777 /var/lib/dex`。
3. `docker run -d --name dex --restart unless-stopped -p 127.0.0.1:5556:5556 -v /etc/dex:/etc/dex:ro -v /var/lib/dex:/var/lib/dex ghcr.io/dexidp/dex:latest dex serve /etc/dex/config.yaml`
4. Caddyfile：`auth.example.com { reverse_proxy 127.0.0.1:5556 }`，reload。
5. 测 `https://auth.example.com/.well-known/openid-configuration` 返回 JSON（issuer 对）。

### 阶段 4（中转）

1. ~~代码返工~~ **已完成**（changelog/2026-08-01-oidc-rework）。二进制现在 ~4.3MB（reqwest+rustls）。
2. 编译 linux/amd64 二进制（Mac 交叉编译，或 VM 上带 swap 编译；注意 rusqlite bundled 需 cc）。
3. scp 上机 + systemd；env：`TETHER_DB`、`OIDC_ISSUER=https://auth.example.com`、`OIDC_AUDIENCE=tether-web`（= Dex staticClient 的 id）、`WEB_ORIGIN`、`BIND=127.0.0.1`、`ADMIN_SUBS=<你在 Dex 里的 sub>`、`MAX_*`。**别设 `TETHER_DEV_USER`**。
   > `sub` 怎么拿：先不设 `ADMIN_SUBS` 起一次，登录后看 `/me` 返回的 `sub`，再填进 systemd unit 重启。
4. Caddyfile：`term.example.com { reverse_proxy 127.0.0.1:8787 }`（WS 自动支持），reload。

### 阶段 5（加固 + 前端）

1. Cloudflare 两条记录切**橙云**；SSL 模式 Full(strict)；Caddy 换 **Cloudflare Origin 证书**（`tls cert key`，不再用自动 HTTPS）。
2. **GCP 防火墙 443/80 只放行 Cloudflare IP 段**（挡绕过 CF 的直打，防 DDoS egress 费）。
3. 网页前端：~~实现 PKCE 登录~~ **已完成**。只剩配置 + 托管：填 `apps/web/.env`（`VITE_RELAY_URL` / `VITE_OIDC_ISSUER` / `VITE_OIDC_CLIENT_ID`）→ `pnpm --filter @tether/web build` → 托管到 CF Pages 或中转根路径 → 把该地址填进 Dex staticClient 的 `redirectURIs`。
   > Dex 的 staticClient 必须是 **public**（`public: true`，无 secret），否则 PKCE 换 token 会被拒。
4. 目标设备装 agent：在网页「我的设备」里生成 DEVICE_TOKEN，填进该设备的 `apps/agent/.env`。

## 5. 关键决策 & 教训（速查，详见 changelog）

- **拓扑跨域** → 身份走 JWT（WS `?token=`、API `Bearer`）+ CORS。（2026-08-01-auth-cross-origin）
- **IdP 选 Dex 不选 Logto**：Logto ~300MB+PG 太重；Dex ~小、只做"签发+暴露 JWKS"，标准 OIDC，中转验证代码通用。（2026-08-01-deployment-and-idp §3）
- **中转=资源服务器**：只验 token，砍掉自签/密码/白名单表；设备归属键 `sub`；设备自助。（2026-08-01-deployment-and-idp §4）
- **IdP 不在热路径**：中转缓存 JWKS 本地验签，终端流量不碰 IdP。（2026-08-01-deployment-and-idp §5）
- **按量云别跑 wall**：GCP 出站按 GB、出中国 ~$0.2+/GB；wall 放含流量套餐机；tether 流量几十 MB/月放 GCP $0。**空闲 WS 不耗流量**（几字节心跳）。（2026-08-01-deployment-and-idp §10）
- **DDoS/egress 费**：入站免费，靠 CF 橙云吸收 + 防火墙只放行 CF IP；预算告警是报警非熔断。（2026-08-01-deployment-and-idp §10）
- **GCP 免费 e2-micro 坑**：默认 e2-standard/balanced 要改 e2-micro/Standard；估价页显示 ~$6 是假象(不减免费额度)，实际 $0；IP 要 Reserve；Dex 无二进制发布→用 Docker。（2026-08-01-deployment-and-idp §9/§11）
- **sudo 老毛病**：NOPASSWD 一次性修死（见 §3）。

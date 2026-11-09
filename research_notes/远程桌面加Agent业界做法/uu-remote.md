# UU 远程 & Chinese Phone→PC Remote Desktop Architecture Patterns

Research date: 2026-11-06. Focus: remote screen + input (not UU 加速器 gaming VPN), with comparable mainstream Chinese products (向日葵/Sunlogin, ToDesk) and open/Western references (RustDesk, TeamViewer) where useful.

**Source hygiene:** Prefer `uuyc.163.com` / NetEase official. Domains such as `uuyc163.com`, `uuycc.com`, `uuyuanchenga.com.cn`, `uupro.com.cn` often mirror or SEO-rewrite UU content; treat claims there as **unverified** unless corroborated by official docs. Marketing latency numbers (e.g. “5–15 ms”) are vendor-framed; treat as claims, not measured fact.

---

## What is UU 远程 and how does it relate to NetEase UU?

### Takeaway

UU 远程 (NetEase UU Remote; formerly GameViewer) is NetEase’s consumer remote-control / game-streaming product at `uuyc.163.com`. It is **not** UU 加速器 (`uu.163.com`); they share brand and reportedly team/network heritage, but are separate apps with different jobs.

### Cited Findings

- Official product is“网易 UU 远程”, positioned as free multi-end remote control for office, games, and assist; slogan“真 4K、真免费、真好用”; platforms listed: Windows, macOS, iOS, Android, Android TV. — [Official homepage](https://uuyc.163.com/)
- Download page lists current clients (as of late Oct 2026): Windows/macOS/iOS ~V4.44.x; Android ~V4.45.0; Android TV V3.5.0 (TV is control-side for Windows only; “暂不支持被控”). — [Official download](https://uuyc.163.com/download/)
- Official help footer / site links“UU 加速器”as a sibling NetEase product, not the same app. — [macOS help footer](https://uuyc.163.com/help/macos.html); [UU 加速器 homepage](https://uu.163.com/)
- Official marketing copy states UU 远程 is“由网易 UU 加速器团队出品”and uses“全球加速节点” / self-developed transport with P2P. — [Official blog: 跨端协作工具](https://uuyc.163.com/blog/20260826-hydkdxzgj.html)
- Independent wiki-style summary: UU 远程 = remote desktop; UU 加速器 = game network acceleration; different products under NetEase. — [Next Token Wiki](https://nexttoken.tv/wiki/products/netease-uu-remote)
- Historical rename: GameViewer rebranded to 网易 UU 远程 (reported Dec period around launch era); article notes early Mac host and file-transfer gaps at rename time (status may be outdated). — [163.com subscription article](https://www.163.com/dy/article/JJ51BS8L05119FRM.html)
- Official warns of fake download sites; real domains are `https://uuyc.163.com/` and activity domain `https://mofang.163.com/`. — [Official anti-phishing post](https://uuyc.163.com/blog/jiamaouuyc.html)
- Xiaomi store listing developer: 广州网易计算机系统有限公司; package `com.netease.uuremote`. — [Mi App Store](https://app.mi.com/details?id=com.netease.uuremote)
- Tencent Yingyongbao listing attributes developer “Netease” and describes phone/tablet/Mac/PC remote of Windows or macOS. — [Yingyongbao](https://sj.qq.com/appdetail/com.tencent.pcgame.netuuyuancheng)

### Inferences

- Brand strategy: attach remote-desktop/game-stream product to the trusted “UU” network brand without merging accelerators into the remote client.
- Product center of gravity is **streaming-first** (4K/144, game keymaps, cloud PC sidebar) more than enterprise fleet management (device groups/audit thinner than Oray/Sunlogin enterprise line).

### Gaps

- No public org-chart or whitepaper proving exact code/infra sharing between UU 加速器 and UU 远程 beyond marketing“团队出品 / BGP 节点”.
- Precise commercial model (what stays free forever vs cloud-PC monetization) is marketing-stated, not audited.

---

## Host install model (daemon, drivers, permissions on macOS/Windows)

### Takeaway

Windows host is a full install with background service(s), optional autostart, and evidence of kernel input drivers; macOS host is a normal app that must be explicitly allowed as“可被控”plus Screen Recording + Accessibility. A Windows“精简版”green host exists for assist without full install.

### Cited Findings

- Windows: settings offer“开机自动启动”and“防止电脑休眠”for unattended readiness after reboot/power restore. — [Official auto-start guide](https://uuyc.163.com/blog/guide-auto-20250527.html)
- Windows remote power-on requires client autostart, WOL-capable NIC/BIOS, and **another online UU device on the same LAN** to send the magic packet; routers/phones can assist. — [Official WOL help](https://uuyc.163.com/help/20241203/40220_1197682.html)
- Windows“被控精简版”: single `.exe`, no install, shows device ID + verification code; post-session code refresh; optional tray autostart; host-only (cannot initiate); shares microphone driver with full client. — [Official green host help](https://uuyc.163.com/help/green.html)
- Uninstall inventory (third-party): install under `C:\Program Files\Netease\GameViewer`; binaries include `GameViewerService.exe`, `GameViewerServer.exe`, `GameViewerHealthd.exe`, `GameViewer.exe`, `StreamerCodecDetector.exe`, `aria2c.exe`, `devcon.exe`, `PsExec64.exe`. — [Advanced Uninstaller listing](https://www.advanceduninstaller.com/UU--3ccea0f47110a06be7b74b813ddd4739-application.htm)
- User incident write-up (medium confidence): claims UU installs kernel drivers `gvinput.sys` / `gvinputmf.sys` and runs `GameViewerService` + multiple GameViewer* processes; blamed for raw-input interception / cursor drift; legacy path still named GameViewer. — [stone09.com post](https://stone09.com/posts/%E8%A7%A3%E5%86%B3%E4%B8%80%E6%AC%A1uu%E8%BF%9C%E7%A8%8B%E5%AF%BC%E8%87%B4%E7%94%B5%E8%84%91%E9%BC%A0%E6%A0%87%E8%87%AA%E5%8A%A8%E6%BB%91%E5%8A%A8)
- macOS host: macOS 11.0+; enable“允许本设备被控”; grant **辅助功能** (input) and **录屏与系统录音** (screen); **restart client** after granting; Mac-as-host from Windows/macOS/Android/iOS (not Android TV); dual-end ≥ 4.7.0. — [Official macOS help](https://uuyc.163.com/help/macos.html)
- Mac-control-Mac: controller needs **输入监控** to pass system shortcuts; known gap: Control+arrow shortcuts not remoted. — [Official macOS help](https://uuyc.163.com/help/macos.html)
- Sunlogin parallel: since macOS 10.14+, Screen Recording + Accessibility (+ Full Disk for files, Mic for voice); permissions must be granted **locally by admin**. — [Oray Mac permissions FAQ](https://sunlogin.oray.com/news/10558.html); [Oray screen-recording explainer](https://sunlogin.oray.com/news/62251.html)

### Inferences

- Unattended Windows host ≈ service + tray + (likely) kernel mouse/keyboard injection for games/low-level input — similar industry pattern to many gaming remotes, higher privilege than pure Accessibility injectors.
- macOS cannot match Windows “install kernel driver + WOL + always-on service” depth; Apple’s TCC model forces interactive, per-permission UX.
- Legacy GameViewer naming in filesystem/services is strong evidence of product lineage after rebrand.

### Gaps

- **No official NetEase document** listing Windows kernel drivers, service names, or capture APIs (DXGI vs GDI vs virtual display).
- macOS LaunchAgent/daemon persistence model not documented publicly (only“允许被控” + permissions).
- Whether macOS uses Virtual HID / IOHID / CGEvent for injection is opaque.

---

## Networking: always-relay vs P2P-first with TURN fallback?

### Takeaway

Industry pattern (UU, ToDesk, 向日葵，RustDesk, TeamViewer-class): **signaling/registration always via cloud; media prefers P2P/UDP hole punch; falls back to vendor relay**. UU users observe “UDP P2P” vs “UDP relay” in UI; ToDesk documents explicit mode letters including RUDP relay/P2P and TCP/UDP relay.

### Cited Findings

- V2EX users report UU session status as **UDP P2P** vs **UDP relay**; discuss UPnP, NAT type, IPv6; some say UU auto-switches to relay when P2P quality is poor; networking described as opaque (few knobs/logs vs Parsec). — [V2EX thread](https://www.v2ex.com/t/1186601)
- Independent technical essay: common pipeline is capture→encode→UDP media with P2P first, TURN/vendor relay on failure; claims UU reuses UU accelerator game network, DXGI + multi-GPU hard encode, UDP P2P then NetEase relay/smart routing; notes UI can show UDP vs relay. — [crtlu.me analysis](https://crtlu.me/archives/346) _(independent; medium confidence on internals)_
- Official UU marketing: relies on“网易游戏加速器积累的 BGP 节点”, P2P hole-punch emphasis, and free high-quality relay positioning vs competitors’throttled free tiers. — [Official latency comparison blog](https://uuyc.163.com/blog/20260812-yuanchengzhuonakuang.html) _(marketing)_
- Official UU proxy help: Windows/macOS clients support no-proxy / system proxy / manual HTTP & SOCKS5 for restricted networks. — [Official proxy help](https://uuyc.163.com/help/proxy.html)
- ToDesk official: prefers RTP; modes RU (RUDP relay), RP (RUDP P2P), P (UDP P2P), N (TCP P2P), T (TCP relay), U (UDP relay); recommends UPnP to raise P2P success. — [ToDesk help](https://www.todesk.com/helpcenter/enterprise-75.html)
- ToDesk engineering post: RTC stack with RTP, delay/loss-based congestion control, adaptive jitter buffer, HARQ (ARQ+FEC); claims ~40 ms e2e in marketing. — [ToDesk RTC article](https://www.todesk.com/news/420.html)
- Oray/向日葵: “P2P 直连 + 云中继”; host registers long-lived connection; punch first; global relay nodes on failure; self-developed change-based compression historically (not VNC/RDP). — [Oray principle article](https://sunlogin.oray.com/news/48469.html); [Oray tech director interview (older)](https://sunlogin.oray.com/news/4487.html)
- Blog post observing Sunlogin SDK flow: register with Oray, then UDP hole punch for media (not always server-forwarded). — [CNBlogs P2P notes](https://www.cnblogs.com/dayoushen/articles/13008838.html) _(older; medium confidence)_
- RustDesk (open reference): rendezvous `hbbs` coordinates NAT punch; relay `hbbr` fallback; UDP/TCP punch + WebRTC ICE racing. — [RustDesk DeepWiki NAT](https://deepwiki.com/rustdesk/rustdesk/2.4-nat-traversal-and-relay); [RustDesk GitHub](https://github.com/rustdesk/rustdesk)
- Cross-product table: TeamViewer/AnyDesk/ToDesk/Sunlogin/Chrome RD/RustDesk all “ID + signaling, direct preferred, relay fallback”; differ in codec openness and self-hosting. — [Mi&Bee comparison](https://blog.mickeyzzc.tech/en/posts/network/remote-access-product-comparison/)

### Inferences

- “Always relay” is **not** the public design of these Chinese majors; free-tier **relay quality** and throttling differentiate products more than whether P2P exists.
- UU’s competitive claim is **relay quality** (game BGP/accelerator heritage) when Chinese cross-ISP P2P fails — common in CGNAT / symmetric NAT / campus nets.
- Media almost always UDP-family; TCP reserved for signaling or worst-case fallback (explicit in ToDesk).

### Gaps

- UU does **not** publish STUN/TURN protocol docs, port lists, or whether “relay” is classic TURN vs proprietary game-path UDP.
- No public packet-format or congestion-control paper from NetEase for UU 远程。
- Official latency bands in UU blogs are not third-party reproducible methodology.

---

## Screen capture and encode stack hints (H.264/H.265, hardware encode)

### Takeaway

Public official hints point to hardware-codec paths sensitive to GPU vendor (NVIDIA/Intel/AMD) and to H.264/H.265 interoperability for“真彩/4:4:4”. Exact capture API and encoder presets are not officially documented; independent analyses converge on DXGI + NVENC/VCN/QSV with software fallback on Windows.

### Cited Findings

- Official 真彩 help: enable True Color / 4:4:4 in display settings; **AMD host GPU does not support 真彩**; NVIDIA hosts do; Intel hosts require matching encode format on controller (example: host Intel H.265 vs controller AMD H.264 fails); Android controllers lack 真彩 UI; iOS controllers support; some older macOS/GPUs cannot. — [Official 真彩 help](https://uuyc.163.com/help/20241216/40221_1200122.html)
- Official marketing: 4K / 144 fps / 真彩 as free features; multi-touch / keyboard / gamepad. — [Homepage](https://uuyc.163.com/)
- Independent essay: desktop remotes should avoid B-frames / long GOP; UU described as DXGI capture + NVENC/VCN/QSV then soft encode; ToDesk/UU sell 4:4:4 because 4:2:0 hurts UI text. — [crtlu.me](https://crtlu.me/archives/346)
- Third-party architecture comparison (lower confidence; not official): UU = DXGI + multi-GPU H.264/H.265 + UDP; Moonlight/Parsec more NVENC-specialized; claims UU input on separate UDP. — [CNBlogs streaming 对比](https://www.cnblogs.com/pcdoctor/p/22513477)
- SEO/mirror pages claim H.264/H.265 hardware encode and bitrate adaptation — **not treated as primary** without official corroboration. — e.g. [uuyuanchenga.com.cn HD page](https://www.uuyuanchenga.com.cn/features/hd-picture.html) _(unofficial mirror)_
- Uninstall listing includes `StreamerCodecDetector.exe`, consistent with runtime codec/GPU probing. — [Advanced Uninstaller](https://www.advanceduninstaller.com/UU--3ccea0f47110a06be7b74b813ddd4739-application.htm)
- ToDesk documents“444 真色彩模式”as a named feature (existence of peer feature). — [ToDesk help index snippet](https://www.todesk.com/helpcenter/enterprise-75.html)
- Oray: GPU + Zero-copy claims; proprietary SADDC codec mentioned in marketing; historical “only transmit changed regions”. — [Oray principle](https://sunlogin.oray.com/news/48469.html); [older tech interview](https://sunlogin.oray.com/news/4487.html)

### Inferences

- 真彩 gating by GPU vendor + H.264/H.265 pair strongly implies **hardware encoder capability matrices**, not a single software x264 path.
- Streaming-oriented remotes (UU/ToDesk/Parsec-class) optimize continuous video; traditional Oray path historically optimized sparse desktop dirty-rect — both coexist in Chinese market.

### Gaps

- Official silence on: DXGI Desktop Duplication vs Windows Graphics Capture; macOS ScreenCaptureKit vs legacy CGDisplayStream; whether B-frames/intra-refresh used; HEVC licensing.
- No public confirmation of HDR pipeline beyond marketing mentions in third-party essays.

---

## Mobile control UX patterns?

### Takeaway

Phone/tablet is a first-class **controller**, optimized for game streaming: virtual keymaps (300+ presets), touch vs pointer modes, gamepad passthrough, privacy black screen, plus office extras (file transfer, remote terminal, wireless second screen). Connection models: same-account device list **or** ID + verification code assist.

### Cited Findings

- Official keymap feature: overlay PC keys on touchscreen; enable via 操作→启用按键映射; official + user schemes; edit size/opacity; share via code; multitouch; virtual mouse; pointer vs touch modes; 3D look controls; Xbox/PS/北通/小鸡; macros. — [Official keyboard feature](https://uuyc.163.com/features/keyboard/)
- App store copy: remote power-on, unlimited file transfer, mobile CLI/terminal, wireless 副屏，multi-monitor, 超级屏 up to 4K144, privacy screen, 4:4:4, port mapping, watch-only mode, custom verification codes, client lock. — [Mi App Store](https://app.mi.com/details?id=com.netease.uuremote)
- Homepage testimonials emphasize iPad + Magic Keyboard, mobile keyboard/mouse, remote gaming without killing PC process. — [Homepage](https://uuyc.163.com/)
- Assist path: ID + code; one-click forbid assist; recent history; green host for recipient. — [Homepage](https://uuyc.163.com/); [green host](https://uuyc.163.com/help/green.html)
- 2026 assist upgrades (NetEase media): custom 8–16 char codes, login-free assist host, client security lock during assist. — [163.com article](https://www.163.com/dy/article/KIRAVM6N0514R9KQ.html)
- Android TV client is control-only for Windows (not host). — [Download page](https://uuyc.163.com/download/)
- Sunlogin mobile: app-store clients; Android host needs screen capture / accessibility / overlay; same-account + ID/code patterns; enterprise hardware for power. — [Oray device setup guide](https://sunlogin.oray.com/news/58132.html); [Oray downloads](https://sunlogin.oray.com/Download/)

### Inferences

- Chinese “phone controls PC” winners treat **game keymap quality** as the differentiator vs pure RDP-like office remotes.
- Dual auth UX: **account binding** for personal machines; **ephemeral codes** for helpdesk/family assist — same pattern as TeamViewer/向日葵.

### Gaps

- No public HCI study of which touch→mouse mapping reduces error rate.
- iOS App Store listing details (entitlements) not fetched in this pass beyond Android stores.

---

## Limitations on macOS (especially input injection / Screen Recording)?

### Takeaway

macOS remote host quality is gated by Apple TCC: without Screen Recording → black screen; without Accessibility → view-only; Mac↔Mac shortcuts need Input Monitoring and focus inside the remote window. External displays have resolution constraints. Mac WOL/remote power is weaker than Windows UU path. These limits apply industry-wide (UU, 向日葵，etc.), not UU-only.

### Cited Findings

- Official: missing Screen Recording → black screen; missing Accessibility → can see but not control; must restart app after grants. — [Official macOS help](https://uuyc.163.com/help/macos.html)
- Official: external physical display resolutions limited by macOS; Control+arrows not transmitted Mac→Mac. — [Official macOS help](https://uuyc.163.com/help/macos.html)
- Official feature page repeats same FAQ. — [Mac feature page](https://uuyc.163.com/features/mac/)
- Independent 2026 Mac review: Retina bandwidth pressure; permission“三件套”; privacy screen + auto-lock after disconnect; watch mode. — [51CTO blog](https://blog.51cto.com/u_17468648/15051196) _(user review; medium confidence)_
- Early GameViewer-era report: Mac host unsupported at rename time — **superseded** by current official Mac host docs (≥4.7). — [163.com historical](https://www.163.com/dy/article/JJ51BS8L05119FRM.html) vs [current help](https://uuyc.163.com/help/macos.html)
- Oray: same black-screen / no-control split; Full Disk needed for file transfer; Mic for voice; local admin grant required. — [Oray Mac FAQ](https://sunlogin.oray.com/news/10558.html)
- UU WOL docs are Windows-centric; Mac not presented as WOL target in the official WOL article. — [Official WOL help](https://uuyc.163.com/help/20241203/40220_1197682.html)

### Inferences

- A Mac-first product cannot “bypass” TCC; UX win is **guided permission choreography + restart prompts**, which UU documents carefully.
- Absolute input fidelity (especially system shortcuts, Secure Input fields, loginwindow, Privacy prompts) remains the hard macOS problem for all vendors; public docs only admit a subset (e.g. Control+arrows).

### Gaps

- Behavior at FileVault lock screen / loginwindow / Secure Input (password fields) not documented by UU.
- ScreenCaptureKit vs legacy APIs; whether UU captures multiple Spaces/Stage Manager correctly — opaque.
- Performance of Apple Silicon hardware encode under UU vs Windows NVENC — no official matrix.

---

## Security model — what is publicly known vs opaque?

### Takeaway

Public security model is **account + device ID/verification code + optional client lock + privacy black screen + compliance badges**. Homepage claims“端到端加密”as a section title; privacy policy emphasizes SSL and standard data protections but does not publish a cryptographic design. Treat detailed E2EE claims on unofficial mirrors as unverified.

### Cited Findings

- Homepage section“端到端加密，安全有保障”with ISMS / privacy management / pentest / 卓信 badges (marketing certifications, not a protocol spec). — [Homepage](https://uuyc.163.com/)
- Privacy policy: collects device/network/logs as needed; uses encryption including SSL; stores PRC data in China; third-party SDKs listed via separate 清单。— [Official privacy policy](https://uuyc.163.com/contact/20240402/40294_1146067.html)
- Client lock: 8–16 char local password; unlock via SMS after 3 failures; lock blocks local settings/exit but **does not block remote connections**. — [Official client lock help](https://uuyc.163.com/help/20251225/40220_1278547.html)
- Assist: refreshable codes; custom codes; forbid assist; watch-only. — [163.com assist article](https://www.163.com/dy/article/KIRAVM6N0514R9KQ.html); [Mi store copy](https://app.mi.com/details?id=com.netease.uuremote)
- Unofficial SEO pages invent detailed “session keys never uploaded” E2EE narratives — **do not treat as fact**. — e.g. [uuyuanchenga privacy page](https://www.uuyuanchenga.com.cn/features/privacy.html)
- Oray older claim: SSL + RSA2048/AES256 for transport. — [Oray tech interview](https://sunlogin.oray.com/news/4487.html)
- ToDesk marketed E2EE in third-party comparisons; RustDesk NaCl E2EE especially when self-hosted. — [Mi&Bee comparison](https://blog.mickeyzzc.tech/en/posts/network/remote-access-product-comparison/)

### Inferences

- Trust model for Chinese consumer remotes is primarily **brand + account OTP + physical possession of host permissions**, not auditable open crypto.
- Kernel drivers / high privileges on Windows expand attack surface regardless of transport encryption.

### Gaps

- No public UU spec for key exchange, whether relay can decrypt, forward secrecy, or cert pinning.
- No independent security audit report URL linked from official homepage (only badge claims).

---

## Lessons for building a similar Mac-first product?

### Takeaway

Copy the **industry connection shape** (ID/account signaling + P2P-first + quality relay) and **mobile keymap UX**, but treat macOS as a permission-and-capture product problem first. Do not assume UU-level free cross-ISP relay without owning network infrastructure; differentiate on Mac permission UX, transparent connection mode, and honest security docs.

### Cited Findings

- Pattern consensus across UU user reports, ToDesk docs, Oray docs, RustDesk: registration/signaling server + NAT traversal + relay fallback. — [ToDesk modes](https://www.todesk.com/helpcenter/enterprise-75.html); [Oray principle](https://sunlogin.oray.com/news/48469.html); [RustDesk NAT](https://deepwiki.com/rustdesk/rustdesk/2.4-nat-traversal-and-relay); [V2EX](https://www.v2ex.com/t/1186601)
- Latency essay’s portable pipeline: capture → encode → net → decode → input return path; input should not share reliable video queues. — [crtlu.me](https://crtlu.me/archives/346)
- Mac permission split (screen vs input vs optional full disk/mic/input monitoring) is mandatory product surface. — [UU macOS help](https://uuyc.163.com/help/macos.html); [Oray Mac FAQ](https://sunlogin.oray.com/news/10558.html)
- UU differentiates with free high-tier streaming features and keymap ecosystem rather than enterprise MDM. — [Homepage](https://uuyc.163.com/); [keymap page](https://uuyc.163.com/features/keyboard/)
- Users criticize UU networking as black-box vs Parsec observability — product lesson for trust. — [V2EX](https://www.v2ex.com/t/1186601)
- Open alternative proves signaling+relay is implementable by mid-size teams; moat is nodes, brand, compliance. — [Mi&Bee](https://blog.mickeyzzc.tech/en/posts/network/remote-access-product-comparison/); [RustDesk](https://github.com/rustdesk/rustdesk)

### Inferences

1. **Mac-first host**: ScreenCaptureKit + Accessibility (+ Input Monitoring on controller) onboarding wizard with forced relaunch; never claim Windows-parity WOL/kernel input.
2. **Show connection mode** (P2P vs relay, RTT, bitrate) — ToDesk letters / UU UDP labels are table stakes for power users.
3. **Separate channels**: video (lossy UDP) vs input (low-latency, independent loss policy) vs files.
4. **Mobile**: ship touch/pointer modes + keymap presets early if phone→PC is the wedge; otherwise office users churn to 向日葵/ToDesk.
5. **Relay economics**: without owned ISP-friendly relays, Chinese cross-province experience collapses to “works on LAN only”; self-host (RustDesk-style) or partner bandwidth.
6. **Security honesty**: publish whether relay is ciphertext-only; avoid unverifiable “E2EE” homepage slogans without a design doc.
7. **Privileges**: prefer user-space injection on Mac; on Windows, kernel filters are common for games but raise support/security cost (see gvinput incident reports).

### Gaps

- No public playbook for Apple notarization + Screen Recording TCC edge cases across macOS versions.
- Cost structure of NetEase relay (how free 4K144 is subsidized) unknown — critical for imitators.

---

## Comparable products — quick architecture pattern map

### Takeaway

UU 远程，ToDesk, 向日葵，TeamViewer-class, and RustDesk share one macro-architecture; they diverge on codec openness, relay ownership, enterprise features, and how aggressively they optimize game streaming vs IT assist.

### Cited Findings

| Product    | Public connection pattern                                                      | Encode hints                                                      | Mobile                | Mac host notes                                                | Confidence                              |
| ---------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------- | --------------------- | ------------------------------------------------------------- | --------------------------------------- |
| UU 远程    | Account/ID + UDP P2P, UDP relay fallback; accelerator-linked nodes (claimed)   | H.264/H.265 HW matrix via 真彩 docs; DXGI claimed by independents | Strong keymap/gamepad | Screen Recording + Accessibility; later than Windows maturity | High for UX docs; low for wire protocol |
| ToDesk     | Documented RU/RP/P/N/T/U; RTP/RTC focus                                        | 444 true color feature; HW encode claimed                         | Full mobile clients   | Same TCC class (not deep-dived here)                          | High for modes (official)               |
| 向日葵     | P2P + cloud relay; Oray peanut-shell heritage                                  | Proprietary / dirty-rect history; GPU claims                      | Mature phone control  | Documented TCC since 10.14                                    | High for permissions; medium for codec  |
| RustDesk   | hbbs punch + hbbr relay; optional self-host                                    | VP8/VP9/AV1 + HW H.264/H.265                                      | Flutter mobile        | Open source platform code                                     | High (source available)                 |
| TeamViewer | ID + direct preferred + vendor relay (~historical ~70% direct cited in survey) | Proprietary + HW                                                  | Strong                | Mature but closed                                             | Medium (secondary survey)               |

Sources: [ToDesk](https://www.todesk.com/helpcenter/enterprise-75.html), [Oray](https://sunlogin.oray.com/news/48469.html), [UU](https://uuyc.163.com/), [RustDesk](https://github.com/rustdesk/rustdesk), [Mi&Bee](https://blog.mickeyzzc.tech/en/posts/network/remote-access-product-comparison/).

### Inferences

- For a new Mac-first agent-adjacent remote: steal **observability + permission UX + channel separation** from best-of-breed; do not plan to outspend NetEase on free nationwide relay on day one.

### Gaps

- Side-by-side lab capture of UU vs ToDesk vs Sunlogin under identical NAT types was not performed in this research pass.

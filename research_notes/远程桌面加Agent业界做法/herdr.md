# Herdr and near-match remote-agent products

Research date: 2026-11-06. Primary products: **Herdr** (`herdr.dev`) as the agent runtime; **Alma** as the GUI + phone hybrid that Chinese indie discourse most often pairs with Herdr / UU 远程。

## Name ambiguity: what is “Herdr”?

### Takeaway

“Herdr” is not ambiguous in 2026 product search: it maps cleanly to **Herdr** (Apache-2.0, `herdr.dev` / `github.com/herdrdev/herdr`), an agent-aware terminal multiplexer / runtime. Near-spellings (Herd, Heydr, HerdR) mostly surface the same product or phone clients built _on_ it (Herdi, Melta, Whip). The“phone operate computer for development task flow”stack Chinese indie developers cite next to Alma and UU 远程 is **Herdr (host agents) + Alma (GUI/chat + optional Mac remote screen)**, with UU 远程 as the older full-desktop fallback.

### Cited Findings

- Official site brands the product **Herdr**: “the runtime your coding agents live on” / native app for running coding agents, with a separate **Herdr TUI** lineage at `herdr.dev/tui` that does not share agents with the newer app/herdr-core path. — [herdr.dev](https://herdr.dev/)
- GitHub org/repo `herdrdev/herdr`: Rust, Apache-2.0, topics include `terminal-multiplexer`, `coding-agents`, `claude-code`, `codex`; homepage `https://herdr.dev`. — [github.com/herdrdev/herdr](https://github.com/herdrdev/herdr)
- Alma’s own docs and marketing call Alma **“the best herdr GUI client”** and document Alma as a graphical client that connects to a local herdr service/socket. — [alma.now](https://alma.now/); [alma.now/docs/zh/features/herdr](https://alma.now/docs/zh/features/herdr)
- Alma author yetone explicitly described prior workflow as **Herdr on the Mac + UU 远程 from the phone**, then shipping a mobile-native Herdr client _inside_ Alma iOS (plus remote desktop), because zooming/typing through UU 远程 into Herdr was painful. — [nitter mirror of yetone post](https://nitter.gq/yetone/status/2115516478254624914)
- Chinese community threads treat Herdr as the host runtime and discuss phone clients around it (Tenimon SSH/Mosh + Herdr; community Alma Android). — [V2EX Tenimon](https://www.v2ex.com/t/1247463); [V2EX Alma Android](https://www.v2ex.com/t/1252709)
- Phone-side products that _name_ Herdr in their title (not alternate spellings of a different company): **Herdi** (“iPhone and iPad client for Herdr”), **Melta** (“Herdr, Claude Code and Codex on your phone”), **Whip** / “Whip Herd”, **AgentSlate**, third-party relays (`herdr-mobile-relay`, `herdr-remote`). — [herdi.app](https://herdi.app/); [getmelta.app](https://getmelta.app/); [Whip README](https://github.com/KaminariOS/whip/blob/main/README.md); [AgentSlate](https://github.com/DanielOu1208/agentslate)
- Product Hunt / press coverage under the same name (GIGAZINE Sep 2026; heise on desktop app; Nicheloom PH launch listing). — [GIGAZINE](https://gigazine.net/gsc_news/en/20260906-herdr/); [heise](https://www.heise.de/en/news/Herdr-desktop-app-A-hub-for-AI-coding-agents-11508175.html); [Nicheloom](https://www.nicheloom.com/launches/2944/)

### Inferences

- Searching “Herd”, “HerdR”, or “Heydr” in this niche is unlikely to yield a competing first-party product; hits resolve to Herdr or livestock/other brands. The user-facing confusion is product _layering_ (Herdr vs Alma vs UU 远程 vs Herdi/Melta), not spelling.
- Best match for “phone operate computer for development task flow”: **Alma iOS paired to desktop Alma + Herdr**, because it combines agent chat/approvals _and_ Mac remote screen. Pure Herdr (SSH/TUI) is agent-console only; UU 远程 is remote-desktop only.

### Gaps

- No reliable evidence of a separate commercial product branded exactly “HerdR” or “Heydr” in the remote-Mac/agent niche as of this research pass.
- Star/upvote counts in secondary aggregators conflict (GitHub README snippets vs KanonAgent/Nicheloom); treat traction numbers as unstable unless re-checked on GitHub/PH live.

---

## What product is Herdr / closest match?

### Takeaway

**Herdr** is an open-source, Rust-based **agent-native terminal multiplexer / session runtime**: a background server owns PTYs and layout; thin clients attach; panes are marked working / blocked / idle / done. Closest “phone for development” companion in Chinese indie discourse is **Alma**, not Herdr itself.

### Cited Findings

- Positioning: agents run in real terminals; Herdr detects/state-tracks them; detach keeps work alive in the server; reattach from any terminal / SSH / phone SSH client. — [github.com/herdrdev/herdr](https://github.com/herdrdev/herdr); [herdr.dev how-to-work](https://herdr.dev/tui/docs/how-to-work/)
- Hierarchy: sessions → workspaces → tabs → panes → optional recognized agent; CLI/socket API lets agents spawn panes, prompt each other, wait on blocked state. — [Developers Digest deep dive](https://www.developersdigest.tech/blog/herdr-deep-dive-agent-terminal-multiplexer); [skills/herdr/SKILL.md](https://github.com/herdrdev/herdr/blob/master/skills/herdr/SKILL.md)
- Platforms (official FAQ): macOS (Apple silicon), Linux (x86_64 and arm64), Windows (x86_64); other machines join over SSH. Free / open source (app, herdr-core, Herdr TUI). — [herdr.dev](https://herdr.dev/)
- Status protocol: agents supporting **OSC 7501** report working/blocked/done/idle; unsupported agents still run without status. — [herdr.dev](https://herdr.dev/); [heise](https://www.heise.de/en/news/Herdr-desktop-app-A-hub-for-AI-coding-agents-11508175.html)
- Install paths commonly cited: `curl -fsSL https://herdr.dev/install.sh | sh`, brew/mise, Windows irm install; app install via `releases.herdr.dev`. — [github.com/herdrdev/herdr](https://github.com/herdrdev/herdr); [Apiyi Alma+herdr guide](https://help.apiyi.com/alma-herdr-claude-code-codex-terminal-chat-setup.html)
- Supported agent examples (docs/press): Claude Code, Codex, Pi, OpenCode, GitHub Copilot CLI, Cursor CLI, Kimi, Qwen Code, etc.; unrecognized panes still work as terminals. — [GIGAZINE](https://gigazine.net/gsc_news/en/20260906-herdr/); [Developers Digest](https://www.developersdigest.tech/blog/herdr-deep-dive-agent-terminal-multiplexer)

### Inferences

- Herdr’s product category is closer to “tmux for coding agents” than to “remote desktop” or “hosted agent cloud.”
- The newer **Herdr app + herdr-core** and legacy **Herdr TUI** are intentionally separate runtimes (official FAQ: they do not share agents).

### Gaps

- Exact current GitHub star count / latest semver not locked in these notes (secondary sources disagree; re-check live if needed).
- Intel Mac support: Alma docs discuss Apple Silicon + Intel for Alma; herdr.dev FAQ emphasizes Apple silicon for the app — Intel Herdr availability should be verified on the download page for a given release.

---

## Remote desktop vs agent console vs hybrid?

### Takeaway

**Herdr alone = agent console / terminal runtime (not remote desktop).** **Alma = hybrid**: herdr GUI/chat client + (on Mac) phone remote screen/control. **UU 远程 = classic remote desktop.** Phone clients like Herdi/Melta/Whip are agent consoles (terminal or chat UX) without claiming full desktop capture unless they explicitly add it.

### Cited Findings

- Herdr: background session server + terminal clients; remote paths are SSH into the machine or `herdr --remote ssh://…` thin-client attach — streaming _terminal UI_, not framebuffer. — [herdr.dev/tui/docs/how-to-work](https://herdr.dev/tui/docs/how-to-work/); [system-design writeup](https://az9713.github.io/herdr-tutorial/architecture/system-design.html)
- Alma desktop: connects to local herdr socket/named pipe; turns panes into chat transcripts (Claude Code / Codex / pi); can flip to real terminal view; manages workspaces/tabs. — [Alma herdr docs](https://alma.now/docs/zh/features/herdr)
- Alma iPhone: push when agent needs you; read/reply/start agents; **远程屏幕** — view and control the Mac desktop (Screen Recording + Accessibility); also simulator control. — [Alma herdr docs](https://alma.now/docs/zh/features/herdr); [alma.now](https://alma.now/)
- yetone’s framing: UU 远程 for whole-desktop remote control of Herdr was not mobile-native; Alma iOS = Herdr GUI client **plus** remote desktop, LAN vs relay auto-select. — [yetone post](https://nitter.gq/yetone/status/2115516478254624914)
- UU 远程：NetEase remote-control product for macOS host; marketing for coding/design/editing remote desktop (HiDPI, high frame rate claims); permissions for screen recording / accessibility. — [uuyc.163.com Mac features](https://uuyc.163.com/features/mac/)
- Melta: phone client for Herdr over **SSH on the phone** (no relay for terminal); push for needs-you; explicitly “not a general SSH client without Herdr.” — [getmelta.app](https://getmelta.app/)
- Herdi: iPhone/iPad client showing Herdr spaces/tabs/panes/agents as **real terminals**; E2E encrypted; relay or own VPN (e.g. Tailscale); not marketed as full Mac desktop control. — [herdi.app](https://herdi.app/)
- AgentSlate: iPhone **remote keypad** for Herdr over Tailscale — status + keys/approvals while the terminal stays on the Mac monitor (anti-pattern to full RDP). — [AgentSlate](https://github.com/DanielOu1208/agentslate)

### Inferences

- For “phone operate computer for development,” the industry pattern splitting roles is: **Herdr owns agent lifecycle on the host**; **phone UX is either (a) agent-native console** or **(b) hybrid console + RDP fallback**. Alma is the clearest (b); Melta/Herdi/Whip are (a); UU 远程 is pure RDP used _alongside_ Herdr historically.

### Gaps

- Whether Alma’s “Remote Screen” is full multi-monitor, audio, file transfer, etc. beyond touch/keyboard/dictation/clipboard is only partially documented on the marketing page.
- Android: Alma official path is weaker (community APK / third-party clients); feature parity with iOS remote screen not confirmed from Alma primary docs in this pass.

---

## Mac host tech stack clues (ScreenCaptureKit, WebRTC, etc.)?

### Takeaway

**Confirmed for Herdr:** Rust client–server multiplexer, PTY ownership, Unix domain sockets / Windows named pipes, bincode client protocol + JSON control API, VT emulation (vendored libghostty-vt), SSH for remote machines — **not** ScreenCaptureKit/WebRTC. **Confirmed for Alma remote access networking:** outbound WSS from desktop to relay, phone HTTPS/WSS, E2E ECDH→AES-256-GCM; optional **WebRTC + TURN** for “phone’s live view of the desktop browser.” **Inferred for Alma Mac screen control:** Screen Recording + Accessibility permissions imply ScreenCaptureKit (or equivalent) capture and CGEvent/Accessibility input injection — **not stated by name** in Alma docs fetched here.

### Cited Findings — Herdr (confirmed architecture)

- Client ↔ server over `herdr-client.sock` with length-prefixed **bincode** frames; separate **JSON line-delimited** API on `herdr.sock`; server owns AppState + PTY actors + detector; frames stream to attached clients. — [system-design](https://az9713.github.io/herdr-tutorial/architecture/system-design.html)
- Terminal emulator path uses **vendored libghostty-vt** (`src/ghostty/`). — [system-design](https://az9713.github.io/herdr-tutorial/architecture/system-design.html)
- Remote attach: `src/remote/` SSH attach, managed SSH config, connection reuse; `herdr --remote ssh://…`. — [system-design](https://az9713.github.io/herdr-tutorial/architecture/system-design.html); [how-to-work](https://herdr.dev/tui/docs/how-to-work/)
- Alma finds Herdr via `HERDR_SOCKET_PATH` / `HERDR_SOCKET`, `~/.config/herdr/sessions/<name>/herdr.sock`, or default `~/.config/herdr/herdr.sock`; Windows named pipe. — [Alma herdr docs](https://alma.now/docs/zh/features/herdr)
- Community architecture note: persistent background Herdr server owns PTYs, VT state, agent detection, virtual TUI rendering, JSON control API — clients are thin. — [OpenAlice-JP herdr-remote-architecture](https://github.com/katsushi2441/OpenAlice-JP/blob/main/docs/reference/herdr-remote-architecture.md) (repo page was empty in one fetch; concept also matches official how-to-work + system-design)

### Cited Findings — Alma / remote screen & relay (confirmed networking; partial media)

- Alma iOS remote screen requires Mac **屏幕录制** and **辅助功能** permissions. — [Alma herdr docs](https://alma.now/docs/zh/features/herdr)
- Alma Relay topology: `desktop Alma ──outbound WSS──▶ relay ◀──HTTPS/WSS── phone`; relays HTTP, SSE, WebSockets; hosted `relay.alma.now`; self-host via Cloudflare Workers (Durable Objects + WebSocket hibernation) or Docker. — [yetone/alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- E2E: authenticated **ECDH** handshake over tunnel, **AES-256-GCM** session; connect code in KDF; relay routes by `sha256(routing token)`; Alma ≥ 0.4.329 refuses plaintext when E2E on. — [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- **TURN_URLS / TURN_SECRET** documented specifically for “the phone’s live view of the **desktop browser** (WebRTC)”; media does not pass through the relay. — [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- Push: APNs (iOS) / FCM (Android) sent by relay on desktop’s behalf; self-hosted relay cannot notify official Alma iOS without the app’s APNs key. — [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)

### Inferences

- Herdr has **no** screen-capture stack: comparing it to ScreenCaptureKit/WebRTC remote-desktop designs is a category error.
- Alma’s full-desktop remote screen almost certainly uses Apple’s modern capture APIs given the Screen Recording entitlement, but **ScreenCaptureKit is inferred**, not quoted from Alma source/docs in this research.
- Alma’s documented WebRTC path is explicitly tied to **desktop browser live view**, which may be a separate feature from “whole Mac desktop” remote screen; do not collapse them without more evidence.
- Herdi Helper as launchd/systemd service + QR pairing with keys on both ends suggests a custom E2E tunnel similar in _role_ to Alma relay, but implementation details (WebRTC vs pure WSS) are not confirmed here beyond Herdi marketing (“end to end encrypted”, relay or Tailscale). — [herdi.app](https://herdi.app/)

### Gaps

- No primary Alma source in this pass that names ScreenCaptureKit, VideoToolbox, ReplayKit, or CoreGraphics for remote screen.
- No public deep dive of Alma’s screen encode/bitrate/input injection path comparable to Herdr’s system-design doc.
- Whether Mac remote screen video rides the same WSS tunnel (chunked frames) vs a WebRTC peer connection is **unconfirmed**.

---

## Client platforms (iOS / Android / Web)?

### Takeaway

**Herdr host:** macOS / Linux / Windows (terminal app + herdr-core). **First-party Herdr has no dedicated mobile app** — phone use is SSH+TUI or third-party clients. **Alma:** desktop Mac/Win/Linux + iPhone TestFlight; Android via community/unofficial paths. Ecosystem phone clients: Herdi (iOS/iPad), Melta (iPhone+Android), Whip (iOS App Store + Android), AgentSlate (iOS), web relays (PWA).

### Cited Findings

- Herdr systems: macOS Apple silicon, Linux x86_64/arm64, Windows x86_64. — [herdr.dev](https://herdr.dev/)
- Herdr phone path without app: any SSH client → run `herdr`; TUI adapts to narrow screens; iPhone example “moshi”. — [how-to-work](https://herdr.dev/tui/docs/how-to-work/)
- Alma desktop: macOS (Apple Silicon and Intel), Windows, Linux; Alma iPhone via TestFlight paired to computer Alma; Remote Screen needs a Mac. — [alma.now](https://alma.now/)
- Apiyi setup guide also mentions an Alma Android APK test package (scope unclear vs official docs). — [Apiyi guide](https://help.apiyi.com/alma-herdr-claude-code-codex-terminal-chat-setup.html)
- Community Alma Android client reimplementing desktop remote-access relay API. — [V2EX](https://www.v2ex.com/t/1252709); GitHub cited there as `lazyeo/alma-android`
- Herdi: iPhone and iPad; requires iOS 26+ and Herdr 0.9.3+; macOS or Linux host with Herdi Helper. — [herdi.app](https://herdi.app/)
- Melta: iPhone and Android; Free; SSH on phone. — [getmelta.app](https://getmelta.app/)
- Whip: native Android or iOS (“Whip Herd” on App Store per README); SSH/Tailscale/Tailcat. — [Whip README](https://github.com/KaminariOS/whip/blob/main/README.md)
- herdr-mobile-relay: installable **mobile web app** for Android/iOS with push, QR setup, Cloudflare / WebRTC / Tailscale options. — [0cv/herdr-mobile-relay](https://github.com/0cv/herdr-mobile-relay)
- Tenimon: iOS SSH/Mosh terminal with deep Herdr integration (V2EX TestFlight). — [V2EX](https://www.v2ex.com/t/1247463)

### Inferences

- The “client platform” answer depends on which layer you mean: Herdr core vs Alma hybrid vs SSH TUI vs web relay.
- iOS is where the Alma-class hybrid (agents + Mac screen) is most developed; Android is fragmented (Melta/Whip/community Alma).

### Gaps

- App Store / TestFlight links and current review status change quickly; versions cited (iOS 26, Herdr 0.9.3) should be re-verified at install time.
- Official Alma Android support level remains unclear from alma.now primary pages fetched here.

---

## How is connection established?

### Takeaway

Multiple parallel patterns exist. **Herdr local:** auto socket/pipe to background server. **Herdr remote:** SSH shell or `herdr --remote`. **Alma remote:** QR/pairing link → LAN direct if possible else E2E Alma relay (desktop dials out). **Herdi:** install helper → QR/code pairing → Herdi relay or user VPN. **Melta/Whip/AgentSlate:** SSH and/or Tailscale, often with a one-shot setup command or bridge.

### Cited Findings

- Herdr local: start `herdr`; server owns panes; detach `ctrl+b q`; reattach `herdr`. — [how-to-work](https://herdr.dev/tui/docs/how-to-work/)
- Herdr remote SSH: `ssh host` then `herdr`; or `herdr --remote workbox` / `herdr --remote ssh://you@server:2222` (local client, remote server, clipboard bridge possible on native remote path). — [how-to-work](https://herdr.dev/tui/docs/how-to-work/)
- Alma↔Herdr local: no config; Alma probes env + standard socket paths / Windows named pipe; also reads login shell env when launched from Dock. — [Alma herdr docs](https://alma.now/docs/zh/features/herdr)
- Alma multi-machine / phone: Settings → Remote Access pairing link/QR; same Wi-Fi direct, else Alma relay E2E; desktop outbound WSS. — [Alma herdr docs](https://alma.now/docs/zh/features/herdr); [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- Herdi: `curl -fsSL herdi.app/install | sh` → launchd/systemd helper prints QR + short code; phone pairs; choose Herdi relay or own VPN; “Herdi never switches routes by itself.” — [herdi.app](https://herdi.app/)
- Melta: phone generates key; paste setup script on Mac (enables Remote Login, optional Tailscale, installs/updates Herdr + notification plugin); SSH from phone; notification server sees pane name + last screen lines only. — [getmelta.app](https://getmelta.app/)
- AgentSlate: Rust bridge on Mac, Tailscale-only listen, `agentslate pair` code, port 8765. — [AgentSlate](https://github.com/DanielOu1208/agentslate)
- Third-party `herdr-remote`: local menu-bar monitoring; remote via Cloudflare tunnel + web dashboard / Telegram. — [dcolinmorgan/herdr-remote](https://github.com/dcolinmorgan/herdr-remote)

### Inferences

- NAT traversal strategies cluster into: **(1) SSH/Tailscale overlay**, **(2) outbound-WSS relay with E2E**, **(3) Cloudflare tunnel in front of a local web relay**. Alma/Herdi prefer (2); Melta/Whip/AgentSlate prefer (1); hobby relays often use (3).
- “No account” claims (Herdi, Melta) still allow a notification or relay service to see limited metadata.

### Gaps

- Exact Alma LAN discovery mechanism (mDNS vs connect-code directed IP) not specified in docs fetched.
- Herdi relay wire protocol / whether it is open source was not confirmed in this pass.

---

## Overlap with Alma-class products?

### Takeaway

Alma is **not a Herdr fork**; it is a **GUI/remote client (and broader local AI app)** that **depends on Herdr** for coding-agent panes. Overlap with UU 远程 is only on the **Mac remote screen** slice. Overlap with Herdi/Melta/Whip is the **phone↔Herdr agent supervision** slice; Alma differentiates with chat-native UX + integrated remote desktop + its own relay.

### Cited Findings

- Alma docs: “herdr 是编程 Agent 运行的地方… Alma 是它的图形客户端”; Alma does not replace herdr — agents keep running in herdr. — [Alma herdr docs](https://alma.now/docs/zh/features/herdr)
- Alma marketing FAQ: “What is the best GUI client for herdr? Alma.” — [alma.now](https://alma.now/)
- yetone: previously used UU 远程 to drive home Mac Herdr; built Alma iOS Herdr client because RDP zoom/text/image UX was bad; merged with Alma’s existing E2E relay. — [yetone post](https://nitter.gq/yetone/status/2115516478254624914)
- Apiyi explainer layers: herdr organizes/runs agents; herdr-core hosts processes; Alma connects and presents chat UI; Computer Use is a separate Alma Mac automation path (Accessibility + Screen Recording helper). — [Apiyi guide](https://help.apiyi.com/alma-herdr-claude-code-codex-terminal-chat-setup.html)
- Comparison table energy in Herdr’s own positioning: vs tmux/Zellij (no agent semantics) vs “agent apps” (desktop-bound) — Herdr claims multiplexer + agent state + SSH attach. — [herdr.chefgroep.nl mirror/marketing](https://herdr.chefgroep.nl/) (secondary mirror; cross-check [herdr.dev](https://herdr.dev/))

### Inferences

- In Chinese indie“Alma / UU 远程 / Herdr”talk tracks, treat them as a **stack**, not rivals: Herdr = runtime, Alma = agent GUI + hybrid remote, UU 远程 = full RDP baseline.
- This repo’s own product shape (relay + device CLI + console for coding agents) is closer to **Alma-class remote agent console** than to Herdr-the-multiplexer or UU 远程-the-RDP — but Herdr is the host-side session substrate many of those consoles attach to.

### Gaps

- Alma’s non-herdr features (generic LLM chat, memory, Computer Use automation) are adjacent product surface; depth not fully researched here beyond noting they exist.
- Competitive pricing / open-source status of Alma app itself (vs open `alma-relay`) not fully pinned — relay is MIT on GitHub; Alma app licensing not verified in this pass.

---

## Strongest candidates map (for “phone operate computer for development”)

| Candidate                                      | Role                                             | Remote desktop?             | Agent console?                 | Best-fit note                                                         |
| ---------------------------------------------- | ------------------------------------------------ | --------------------------- | ------------------------------ | --------------------------------------------------------------------- |
| **Herdr**                                      | Host runtime / TUI multiplexer                   | No (SSH terminal only)      | Yes                            | Correct resolution of “Herdr”                                         |
| **Alma**                                       | GUI client + iOS hybrid                          | Yes (Mac screen from phone) | Yes (chat over herdr)          | **Strongest overall match** to phone→dev task flow cited with Alma/UU |
| **UU 远程**                                    | Classic RDP                                      | Yes                         | No (unless you RDP into Herdr) | Historical companion, not agent-native                                |
| **Herdi**                                      | Official-adjacent? iOS terminal client for Herdr | No                          | Yes (real terminals)           | Agent phone UX without desktop capture                                |
| **Melta**                                      | iOS/Android Herdr client over SSH                | No                          | Yes                            | No-relay SSH philosophy                                               |
| **Whip / AgentSlate / Tenimon / mobile-relay** | Ecosystem clients                                | Mostly no                   | Yes                            | Variants on SSH/Tailscale/web relay                                   |

---

## Sources prioritized (recent / primary)

- [https://herdr.dev/](https://herdr.dev/)
- [https://herdr.dev/tui/docs/how-to-work/](https://herdr.dev/tui/docs/how-to-work/)
- [https://github.com/herdrdev/herdr](https://github.com/herdrdev/herdr)
- [https://az9713.github.io/herdr-tutorial/architecture/system-design.html](https://az9713.github.io/herdr-tutorial/architecture/system-design.html)
- [https://alma.now/](https://alma.now/)
- [https://alma.now/docs/zh/features/herdr](https://alma.now/docs/zh/features/herdr)
- [https://raw.githubusercontent.com/yetone/alma-relay/main/README.md](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- [https://herdi.app/](https://herdi.app/)
- [https://getmelta.app/](https://getmelta.app/)
- [https://uuyc.163.com/features/mac/](https://uuyc.163.com/features/mac/)
- [https://nitter.gq/yetone/status/2115516478254624914](https://nitter.gq/yetone/status/2115516478254624914)
- [https://www.developersdigest.tech/blog/herdr-deep-dive-agent-terminal-multiplexer](https://www.developersdigest.tech/blog/herdr-deep-dive-agent-terminal-multiplexer)
- [https://gigazine.net/gsc_news/en/20260906-herdr/](https://gigazine.net/gsc_news/en/20260906-herdr/)

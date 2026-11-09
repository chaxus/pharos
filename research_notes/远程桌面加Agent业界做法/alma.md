# Alma (remote Mac / AI coding agent control)

Research date: 2026-11-06. Primary product match for “phone-control-of-Mac coding agents” is **Alma at [alma.now](https://alma.now)** (maker: GitHub user **yetone**). A second product also named Alma exists at [almaorb.com](https://almaorb.com) (Almaorb LLC / Marco Nahmias) — similar surface pitch, different company and stack. Notes below center on **alma.now** unless labeled otherwise.

Confidence legend used inline: **confirmed** = primary docs / official repo / official site; **secondary** = third-party writeup citing product UI; **marketing** = positioning claims without technical proof; **unverified** = not found in public sources checked.

## What is Alma and who makes it?

### Takeaway

Alma (alma.now) is a local-first desktop AI agent app that also acts as a GUI client for the **herdr** agent runtime, with an iPhone companion for approvals, agent chat, and Mac remote-screen control. It is made by independent developer **yetone**; the app appears proprietary/freeware, while the remote-access relay is open-sourced.

### Cited Findings

- Alma markets itself as “the GUI client for herdr on Mac, Windows, Linux and iPhone,” turning Claude Code, Codex, and pi sessions into chat UIs, plus multi-provider chat/memory — [Alma homepage](https://alma.now/)
- Docs: “Local-First, Memory-First AI Agent app” and “also the GUI client for herdr” — [Introduction | Alma Docs](https://alma.now/docs/guide/)
- Desktop installs as `.dmg` / `.exe` / Linux packages from the site (not Mac App Store); iPhone via TestFlight beta paired to desktop — [Installation](https://alma.now/docs/guide/installation); [TestFlight “Alma Agent” beta](https://testflight.apple.com/join/rSzrhtBH)
- Publisher identity: winget/Flatpak list publisher **yetone**, package `yetone.Alma`, copyright “© 2026 Alma”; Flatpak labels license **Proprietary** — [winstall yetone.Alma](https://winstall.app/apps/yetone.Alma); [FlatPark now.alma.Alma](https://flatpark.org/apps/now.alma.Alma/)
- Release archive and feedback: [yetone/alma-releases](https://github.com/yetone/alma-releases) (points to alma.now / feedback.alma.now); plugins repo [yetone/alma-plugins](https://github.com/yetone/alma-plugins)
- Self-hostable remote relay: [yetone/alma-relay](https://github.com/yetone/alma-relay) (MIT), authored under yetone
- Pricing: download is presented as free; winget metadata says **Freeware**; third-party guide: “Free download,” no pricing page, long-term monetization unspecified; Alma app itself “isn’t open source” — [Apiyi setup guide (2026-11-04)](https://help.apiyi.com/en/alma-herdr-claude-code-codex-terminal-chat-setup-en.html); [Wingetly](https://wingetly.io/apps/yetone/alma)
- **Disambiguation — Almaorb Alma**: separate product at [almaorb.com](https://almaorb.com) by **Almaorb, LLC** (Florida), founder **Marco Nahmias** (`marco@almaorb.com`); voice-first Rust/GPU native IDE-like app for Claude Code / Codex / Gemini CLI with Alma Mobile as “remote control for the Mac” — [About Almaorb](https://almaorb.com/about); [Alma Mobile](https://almaorb.com/mobile). Won Cursor Miami Ship Night prize (Aug 2026) per [almaorb press](https://almaorb.com/press). No shared ownership evidence with alma.now/yetone found.
- Other “Alma” collisions (finance apps, etc.) exist in the wild; for coding/remote-Mac, the two relevant products are **alma.now** and **almaorb.com**.

### Inferences

- For comparisons to phone→Mac coding-agent consoles (and this repo’s problem space), **alma.now + herdr** is the closer match: herdr panes, agent approvals on phone, Remote Screen, open relay protocol.
- Almaorb is more “native multi-agent desktop + mobile remote control,” less “herdr GUI + screen share,” with thinner public networking docs.

### Gaps

- No public company page / legal entity for alma.now beyond “yetone” GitHub identity.
- No official pricing page or SLA for hosted `relay.alma.now`.
- whether `yetone/alma` application source is public was not confirmed (releases/plugins/relay are; app described as proprietary by secondary packagers).

## Is it primarily remote desktop, agent steering, or both?

### Takeaway

**Both**, with agent steering as the core product and remote desktop as an explicit companion feature (Mac-only for full Remote Screen). Alma is not “just VNC”: agent transcripts, needs-you ranking, and approvals are first-class; screen control is marketed as “your desk in your pocket.”

### Cited Findings

- Agent console: herdr panes shown as chats; status groups Needs input / Working / Done; composer sends into the pane “as if you had typed it there”; real terminal still available — [herdr GUI client docs](https://alma.now/docs/features/herdr)
- Phone: push when agent needs you; tap answers / approve commands; type into terminal — [alma.now FAQ](https://alma.now/)
- Remote Screen: “See the whole desktop live and drive it from the phone”; touch-as-mouse, keyboard, dictate/paste — [alma.now](https://alma.now/)
- Official FAQ: “Remote Screen, seeing and controlling the desktop from the phone, needs a Mac” — [alma.now](https://alma.now/)
- Architecture split (secondary but aligned with docs): herdr runs agents; Alma is GUI client and does not host the agents itself — [Apiyi guide](https://help.apiyi.com/en/alma-herdr-claude-code-codex-terminal-chat-setup-en.html)
- Almaorb similarly claims both agent sessions and “remote control for the Mac,” but positions voice/desktop IDE as primary — [almaorb.com/mobile](https://almaorb.com/mobile)

### Inferences

- Product category: **agent ops console with optional remote desktop**, not a general-purpose remote-desktop competitor that added agents later.
- Closest peer framing for industry notes: phone approvals + structured agent UI + optional full-screen control when you need the real desktop/browser/IDE.

### Gaps

- No public metrics on how often users use Remote Screen vs agent chat-only.
- Depth of Windows/Linux remote screen not documented as available (Remote Screen called out as Mac-only).

## How does the Mac host connect (outbound only? Tailscale? WebRTC? proprietary relay)?

### Takeaway

**Confirmed:** desktop Alma dials **outbound WSS** to Alma’s relay (hosted `relay.alma.now` or self-hosted); phone talks HTTPS/WSS to the relay; same-LAN direct path is also claimed. **Not** Tailscale/VPN-required. WebRTC appears for **live browser view** TURN credentials, not as the primary control plane. Protocol is openly documented in alma-relay.

### Cited Findings

- Marketing/docs: “End-to-end encrypted over Alma's relay, or direct on the same Wi-Fi” — [alma.now](https://alma.now/); multi-computer: “straight over the local network when it can, and through the end-to-end encrypted Alma relay otherwise” — [herdr docs](https://alma.now/docs/features/herdr)
- Relay README diagram and text: `desktop Alma ──outbound WSS──▶ your relay ◀──HTTPS/WSS── Alma on your phone`; “no port forwarding, no VPN”; hosted relay `relay.alma.now`; self-host via Cloudflare Workers (Durable Objects + WebSocket hibernation) or Docker/Node — [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- Security: default E2E via authenticated ECDH → AES-256-GCM; connect code in KDF; relay stores nothing on disk; routes by `sha256(routing token)`; Alma ≥ 0.4.329 refuses plaintext when E2E on — [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- Wire protocol: desktop registers on `WSS /agent?th=<tokenHash>`; phone uses `/c/<token>/…`; frames for HTTP proxy (`hreq`/`hres`/`hchunk`), bridged WebSockets (`wopen`/`wmsg`), push notifications — [PROTOCOL.md](https://raw.githubusercontent.com/yetone/alma-relay/main/docs/PROTOCOL.md)
- WebRTC: env `TURN_URLS` / `TURN_SECRET` “Serve TURN credentials for the phone's **live view of the desktop browser** (WebRTC)”; “Media never passes through [the relay]” — [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- Pairing: Settings › Remote Access pairing code / QR; phone pairing link can carry relay address for self-hosted — [Installation](https://alma.now/docs/guide/installation); [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- Contrast: **herdr** itself often uses SSH / Tailscale for remote TUI attach (`herdr --remote`) — different layer than Alma Remote Access — [HN: Herdr native app](https://news.ycombinator.com/item?id=50298436)

### Inferences

- Control plane = proprietary Alma remote-access protocol over a **store-and-forward relay** (HTTP/SSE/WS tunneling), architecturally similar in spirit to outbound-only device↔relay designs.
- WebRTC is an adjunct for browser live view, not the documented path for agent API or (explicitly) full desktop Remote Screen transport.
- Same-Wi-Fi “direct” path is product-claimed; exact discovery/handshake (mDNS vs relay-negotiated P2P) not detailed in fetched docs.

### Gaps

- Exact transport for full-desktop Remote Screen frames (raw WS binary vs WebRTC vs other) not stated in PROTOCOL.md (protocol only defines opaque HTTP/WS tunnels).
- Whether LAN “direct” skips the relay entirely, or only short-circuits after discovery, unverified.
- Almaorb mobile pairing networking (relay vs WebRTC vs account sync) not publicly documented in comparable depth.

## How is screen streaming and input control described?

### Takeaway

Public materials describe a phone-driven remote desktop: live Mac desktop, touch→mouse (tap/hold/drag/pinch), on-screen keyboard, dictation into Mac, clipboard paste, plus live Mac browser PiP and wrapped terminals. Low-level codec/FPS/injection APIs are not published.

### Cited Findings

- “See the whole desktop live and drive it from the phone. Turn it sideways and it fills the screen.” — [alma.now](https://alma.now/)
- Input mapping: “Touch is the mouse. Tap to click, hold to right-click, drag to scroll, pinch to zoom.”; “A real keyboard… esc, tab and arrow keys”; “Dictate into the Mac; copy on one, paste on the other” — [alma.now](https://alma.now/)
- Also: watch agent’s browser live / PiP; real terminals wrapped to phone width with esc, ^C, arrows — [alma.now](https://alma.now/)
- Docs: Remote Screen “see and control your Mac's screen”; Simulator watch/drive iOS Simulator or Android emulator on that computer — [herdr docs](https://alma.now/docs/features/herdr)
- Permissions called out for Remote Screen: Screen Recording + Accessibility — [herdr docs](https://alma.now/docs/features/herdr)
- Separate AI “Computer Use” (agent operating native Mac apps, not phone RD): signed helper + Accessibility + Screen Recording; background without stealing focus; per-app approval; action logs local — [Apiyi guide](https://help.apiyi.com/en/alma-herdr-claude-code-codex-terminal-chat-setup-en.html) (**secondary**, based on in-app Settings UI screenshots)

### Inferences

- Two distinct control surfaces: (1) **human Remote Screen** from phone; (2) **agent Computer Use** on the Mac — both need the same macOS permission classes.
- Screen streaming implementation details are intentionally opaque; only UX and permissions are public.

### Gaps

- No public statement of capture API (ScreenCaptureKit vs other), encoding, bitrate, or input injection mechanism (CGEvent / Accessibility APIs).
- No confirmation whether Remote Screen works when Mac display is asleep/locked.
- Almaorb screen/input mechanism not documented beyond “terminals and browser” on phone.

## How does AI/agent workflow fit in?

### Takeaway

Agents run in **herdr** (Claude Code, Codex, pi, etc.); Alma attaches to herdr’s local socket/pipe, renders transcripts as chat, surfaces who needs input, and mirrors that to phone. Separately, Alma’s own chat agent has tools, MCP, Chrome Relay, Computer Use, and messaging Channels — a general agent desktop that also remote-operates.

### Cited Findings

- Connects to herdr server via `HERDR_SOCKET_PATH` / session socket under `~/.config/herdr/…` (Windows named pipe) — [herdr docs](https://alma.now/docs/features/herdr)
- Claude Code / Codex / pi get rich chat transcripts (tool calls, subagents, file changes); other herdr programs appear as live terminals — [herdr docs](https://alma.now/docs/features/herdr); [alma.now FAQ](https://alma.now/)
- Does not require changing herdr workflow; can also start agents/workspaces from Alma `+` menu — [alma.now](https://alma.now/)
- Alma’s own tools: files, shell, web, browser, Chrome Relay (CDP via extension), MCP, memory — [Tool Use](https://alma.now/docs/features/tools); [Chrome Relay](https://alma.now/docs/features/chrome-relay)
- Channels (Telegram, Discord, Feishu, Lark, WeChat, Email) for chatting away from desk — [Apiyi guide](https://help.apiyi.com/en/alma-herdr-claude-code-codex-terminal-chat-setup-en.html) (**secondary**)
- Privacy claim: keys and history stay on machine; “we don't operate any cloud servers that process your data” — [Introduction](https://alma.now/docs/guide/) — note this coexists with a **hosted relay** for remote access (ciphertext only if E2E on)
- Almaorb: first-class Claude Code / Codex / Gemini CLI columns, voice agent, built-in browser with 80+ tools, sessions survive restart; BYO keys, “no model markup” — [almaorb.com](https://almaorb.com/)

### Inferences

- Alma.now’s differentiation vs pure remote desktop: **structured agent state** (needs-you, approvals, transcripts) over the wire, with RD as escape hatch.
- Alma’s own Computer Use / Chrome Relay are orthogonal to herdr agents but share the “control the machine” theme.

### Gaps

- Exact protocol between Alma and herdr (beyond Unix socket discovery) not published in Alma docs fetched.
- Relationship between Alma chat tool permissions and herdr agent permission prompts on phone not fully specified.

## What permissions does macOS require (Screen Recording, Accessibility)?

### Takeaway

**Confirmed for Remote Screen:** Screen Recording and Accessibility must be allowed for Alma. **Secondary for Computer Use:** same two plus a signed helper; Activity Recorder implies ongoing screenshot/OCR (also Screen Recording class). Gatekeeper “Open anyway” noted on first launch.

### Cited Findings

- “Remote Screen: … The Mac needs Screen Recording and Accessibility allowed for Alma.” — [herdr GUI client docs](https://alma.now/docs/features/herdr) (**confirmed**)
- First-launch macOS security warning; right-click Open — [Installation](https://alma.now/docs/guide/installation)
- System requirements doc claims “macOS 26 or later” — [Introduction](https://alma.now/docs/guide/) (may be typo/marketing for a future macOS versioning scheme; treat carefully)
- Computer Use: signed helper + Accessibility + Screen Recording; strict per-app approval recommended — [Apiyi](https://help.apiyi.com/en/alma-herdr-claude-code-codex-terminal-chat-setup-en.html) (**secondary**)
- Activity Recorder: periodic screenshots + local OCR — [Apiyi](https://help.apiyi.com/en/alma-herdr-claude-code-codex-terminal-chat-setup-en.html) (**secondary**)

### Inferences

- Any Alma feature that sees pixels or injects input will hit the same TCC buckets Apple requires of remote-desktop and automation apps.
- Docs do not list Full Disk Access as required for Remote Screen (absence ≠ proof it is never requested for file tools).

### Gaps

- No official Alma docs page dedicated to Computer Use permissions (only Remote Screen sentence + third-party UI description).
- Automation / Input Monitoring / Microphone (dictation) entitlements not exhaustively listed in official docs fetched.

## Any public engineering writeups?

### Takeaway

The strongest engineering primary source is the open **alma-relay** repo (README + PROTOCOL.md): outbound WSS agent tunnel, E2E crypto, Cloudflare DO / Node editions, TURN for browser WebRTC, APNs/FCM push caveats. Broader Alma/herdr coverage is marketing pages, docs, a 2026 Apiyi hands-on guide, and sparse HN mentions; herdr has richer HN threads but about the TUI/runtime, not Alma’s RD stack.

### Cited Findings

- **Primary engineering:** [yetone/alma-relay](https://github.com/yetone/alma-relay) README + [docs/PROTOCOL.md](https://raw.githubusercontent.com/yetone/alma-relay/main/docs/PROTOCOL.md) — full remote-access wire protocol, security model, self-host deploy (Workers / Docker / reverse proxy), protocol 2 binary frames & flow control
- Push limitation: self-hosted relay cannot notify official Alma iOS app (APNs team key); Android via FCM similarly project-bound — [alma-relay README](https://raw.githubusercontent.com/yetone/alma-relay/main/README.md)
- Community relay token portal: [community.alma.now/connect-desktop](https://community.alma.now/connect-desktop)
- Hands-on / secondary: Apiyi “Getting Started with Alma…” (2026-11-04) — settings inventory, Computer Use UI, TestFlight pairing steps — [help.apiyi.com](https://help.apiyi.com/en/alma-herdr-claude-code-codex-terminal-chat-setup-en.html)
- Early HN: “Alma, Elegant AI Provider Orchestration” (alma.now), thin discussion — [HN item 46332953](https://news.ycombinator.com/item?id=46332953)
- herdr HN (adjacent, not Alma-authored): agent multiplexer, remote via SSH/Tailscale, native app — e.g. [HN 48714802](https://news.ycombinator.com/item?id=48714802), [HN 50298436](https://news.ycombinator.com/item?id=50298436)
- Almaorb press/engineering surface: Rust + GPU UI claims on homepage; enterprise crypto notes (XChaCha20-Poly1305 sealed sync) — [almaorb.com](https://almaorb.com/); [enterprise](https://almaorb.com/enterprise) — not a deep networking writeup

### Inferences

- For architecture comparisons (relay vs P2P vs Tailscale), **alma-relay PROTOCOL.md is the citable artifact**; treat marketing “E2E relay or same Wi-Fi” as the user-facing summary of that design.
- Lack of a long-form “how we built Remote Screen” post means codec/input details remain reverse-engineering territory.

### Gaps

- No official long-form blog post found on screen-capture / input-injection internals for Alma Remote Screen.
- No Indie Hackers / deep Twitter AMA corpus fetched in this pass beyond Apiyi’s citation of an X user (@rubickeho) tagging @yetone.
- Almaorb networking internals remain largely marketing-level.

---

## Quick reference (alma.now)

| Dimension    | Public picture                                               | Confidence            |
| ------------ | ------------------------------------------------------------ | --------------------- |
| Maker        | yetone (GitHub); proprietary desktop app; MIT alma-relay     | High                  |
| Category     | Agent console (herdr GUI) + Mac Remote Screen + own AI tools | High                  |
| Phone        | iOS TestFlight; Android APK mentioned secondarily            | High / Medium         |
| Host connect | Outbound WSS to relay; LAN direct claimed; no VPN required   | High                  |
| Screen/input | Live desktop + touch mouse/keyboard; SR + Accessibility      | High (UX); Low (impl) |
| Agent path   | herdr local socket; phone approvals/push via relay           | High                  |
| Pricing      | Free download / freeware; hosted relay free tier unclear     | Medium                |
| Open tech    | alma-relay + PROTOCOL.md; app source not public              | High                  |

## Sources checked (2024–2026 where dated)

- https://alma.now/ and docs under https://alma.now/docs/
- https://github.com/yetone/alma-relay (+ PROTOCOL.md)
- https://github.com/yetone/alma-releases , https://github.com/yetone/alma-plugins
- https://testflight.apple.com/join/rSzrhtBH
- https://help.apiyi.com/en/alma-herdr-claude-code-codex-terminal-chat-setup-en.html (2026-11-04)
- https://almaorb.com/ , /mobile , /about , /enterprise , /press
- HN threads on Alma / herdr as linked above

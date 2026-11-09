# Industry patterns: macOS-host remote desktop + optional AI agent control

Scope: technical landscape for Mac-first hosts with phone/web clients (Alma / Herdr-class / UU 远程-comparable products). Findings below mark **standard industry practice** vs **speculative / product-specific** where relevant. Notes are for a small team comparing architecture options, not a product recommendation.

---

## What is the modern recommended Mac capture+encode path?

### Takeaway

Industry consensus for new Mac remotes is **ScreenCaptureKit → VideoToolbox (H.264 or HEVC, low-latency, no B-frames) → packetize**, not CGDisplayStream. CGDisplayStream is obsoleted in the macOS 15 SDK; unattended VNC-class apps additionally chase Apple’s restricted `com.apple.developer.persistent-content-capture` entitlement.

### Cited Findings

- Apple’s ScreenCaptureKit sample documents high-performance capture via content filters (displays/apps/windows), `SCStreamConfiguration` (fps, queue depth, pixel format), and stream output for video frames and audio. — [Apple: Capturing screen content in macOS](https://developer.apple.com/documentation/screencapturekit/capturing-screen-content-in-macos)
- Building FreeRDP against the macOS 15 SDK fails because `CGDisplayStreamStart/Stop/Create…` and related symbols are marked unavailable with the note “Please use ScreenCaptureKit instead.” — [FreeRDP #10558](https://github.com/FreeRDP/FreeRDP/issues/10558)
- Jump Desktop states Apple introduced a **Persistent Content Capture** entitlement for unattended remotes; Jump Connect 6.10.33 ships it so macOS shows Jump under Privacy → **Remote Desktop** and stops monthly/re-auth nags for that path. Sequoia betas previously forced weekly/restart re-authorization for both legacy and ScreenCaptureKit APIs. — [Jump Desktop Support](https://support.jumpdesktop.com/hc/en-us/articles/29070118000781-macOS-Sequoia-Screen-Recording-Policies-and-Jump-Desktop-Connect)
- Apple documents `com.apple.developer.persistent-content-capture` (macOS 14.4+) as a Boolean for VNC apps needing persistent screen capture; apps must **request permission from Apple** before using it. — [Persistent Content Capture entitlement](https://sosumi.ai/documentation/bundleresources/entitlements/com.apple.developer.persistent-content-capture)
- Engineering writeups aimed at remotes describe the concrete encode path: SCK frames as NV12/`CVPixelBuffer` → `VTCompressionSession` with `EnableLowLatencyRateControl`, hardware encoder required, `RealTime=true`, `AllowFrameReordering=false` (no B-frames), often infinite GOP + on-demand IDR. — [slop-desk host capture/encode notes](https://github.com/aislopware/slop-desk/blob/dc64b6fa/docs/02-host-capture-encode.md); [Zero-Latency-Video README](https://github.com/android-varx/Zero-Latency-Video); [TargetBridge how-it-works](https://marcocaciotti.it/targetbridge/how-it-works/); [Screen Ferry](https://screenferry.com/)
- A native macOS RDP server project combines ScreenCaptureKit + VideoToolbox AVC420 with CoreGraphics input injection; it notes ScreenCaptureKit generally cannot capture from an SSH-only (no GUI) session. — [macrdp-cpp](https://github.com/zx1991/macrdp-cpp)
- Third-party analysis: for any third-party `SCStream`, the menu-bar recording indicator is mandatory/unsuppressible; the recurring “bypass the system private window picker” prompt on macOS 15+ is separate and mitigated by either `SCContentSharingPicker` (attended) or the Jump playbook (Remote Desktop TCC + persistent-content-capture entitlement). Legacy `CGDisplayStream`/`CGWindowListCreateImage` is deprecated and triggers more consent alerts. — [Crabfleet: Screen-Recording Indicator & ScreenCaptureKit](https://docs.crabfleet.ai/screen-recording-indicator.html)

### Inferences

- **Standard practice for a Mac-first product in 2025–2026:** design the host daemon around ScreenCaptureKit + VideoToolbox from day one; treat CGDisplayStream as a dead end for new code.
- **Standard practice for unattended remotes that want App Store / notarized UX parity with Jump:** budget calendar time for Apple’s restricted entitlement review; without it, expect Sequoia+ re-auth friction and the Screen Recording indicator.
- **Practical encode defaults for remotes (industry pattern, not Apple mandate):** H.264 Baseline/Main with low-latency rate control for broadest phone/web decode; HEVC when both ends are Apple Silicon and you control the client; prefer dropping stale frames over buffering (interactive remotes ≠ VoD).
- Cursor-drawing client-side (`showsCursor = false` on SCK) is a common latency trick in gaming/remote stacks; treat as optional polish once the pipeline works.

### Gaps

- No public Apple quantitative latency/CPU benchmarks comparing SCK+VT vs older paths under identical remote-desktop workloads were found in this pass.
- Exact eligibility criteria and turnaround time for `persistent-content-capture` are not published in detail beyond “request via form / VNC apps.”
- Alma / Herdr / UU 远程 internal capture stacks are not publicly documented; comparisons to them must stay at product-behavior level unless reverse-engineered (out of scope here).

---

## How do open-source remotes solve NAT and auth?

### Takeaway

Open-source remotes converge on **outbound registration + rendezvous/signaling + try direct (hole punch / ICE) + fall back to relay**, with **auth owned by the product** (password/pairing/keys), not by the media path. Patterns differ mainly in whether the data plane is custom UDP (RustDesk, Sunshine/Moonlight), WebRTC (Selkies opt-in, LiveKit/CF Calls), or HTTP gateway translation (Guacamole).

### Cited Findings

**RustDesk (custom UDP/TCP + optional WebRTC, self-hostable)**

- Architecture: controller queries **HBBS** rendezvous for peer reachability; attempts TCP/UDP hole punching (and can race WebRTC); falls back to **HBBR** relay when direct fails. — [RustDesk Architecture Overview (DeepWiki)](https://deepwiki.com/rustdesk/rustdesk/2-architecture-overview)
- HBBS punch-hole path rejects requests when a configured `licence_key` does not match (`LICENSE_MISMATCH`); also handles LAN same-intranet local-addr fetch, force-relay when one side is LAN and the other is not, and offline peers. — [rustdesk-server `rendezvous_server.rs`](https://github.com/rustdesk/rustdesk-server/blob/master/src/rendezvous_server.rs); [hbb_common `rendezvous.proto`](https://github.com/rustdesk/hbb_common/blob/main/protos/rendezvous.proto)
- Auth layers after rendezvous: signed peer public keys from HBBS, sodiumoxide key exchange + secretbox stream encryption, salted SHA-256 password challenge with constant-time compare, optional 2FA/trusted devices, rate limits on unauthorized connections, optional interactive host approval. — [RustDesk Security and Authentication (DeepWiki)](https://deepwiki.com/rustdesk/rustdesk/2.5-security-and-authentication)

**Sunshine / Moonlight (GameStream-style custom UDP)**

- Stack: NVHTTP (discovery/pairing/TLS) → RTSP negotiation → separate UDP streams for video, audio, and ENet control. — [Sunshine Network Streaming Architecture](https://deepwiki.com/LizardByte/Sunshine/4-network-streaming-architecture)
- Internet access typically needs port forwarding / UPnP / NAT-PMP / PCP; Moonlight’s MISS tool automates mappings for the GameStream port set and can run UDP relays when router mapping is broken; multi-hop/CGNAT remains hard. — [MISS DeepWiki](https://deepwiki.com/moonlight-stream/Internet-Hosting-Tool/2.2-miss-moonlight-internet-streaming-service)

**Selkies (browser-first, WebSocket default)**

- Default transport is **one WebSocket/TCP** (WebCodecs client) so infrastructure that already runs noVNC can switch without opening many ports; WebRTC is opt-in and then needs STUN/TURN. — [Selkies design](https://docs.selkies.io/latest/design)
- WebRTC mode documents STUN for discovery, TURN for hard NAT, `--webrtc-public-ip` for 1:1 cloud NAT, ICE-lite, UDP mux / port ranges; warns that a single distant public TURN adds latency. — [Selkies WebRTC and Firewall](https://docs.selkies.io/latest/firewall)

**Apache Guacamole (HTML5 gateway, not peer WebRTC)**

- Browser speaks Guacamole protocol over HTTP/WebSocket to a Java web app; web app forwards to **guacd**, which loads protocol plugins (VNC/RDP/…) and talks to the real desktop servers. Auth lives in the web application layer; guacd is the protocol translator. — [Guacamole architecture](https://guacamole.apache.org/doc/gug/guacamole-architecture.html)

**Managed WebRTC platforms (LiveKit, Cloudflare Realtime)**

- LiveKit SFU: publisher sends encoded media once; SFU forwards without re-encode; adapts layers per subscriber; self-host single-node or multi-node with Redis. Screen share is a normal video track; agents can subscribe. — [LiveKit SFU](https://docs.livekit.io/reference/internals/livekit-sfu/); [LiveKit screen sharing](https://docs.livekit.io/transport/media/screenshare/); [LiveKit media overview](https://docs.livekit.io/transport/media/)
- LiveKit cloud-gaming demos publish HW H.264 to LiveKit and send input on data channels (unreliable mouse move, reliable clicks/keys). — [LiveKit: Yeah, but can it run DOOM?](https://www.livekit.io/blog/yeah-but-can-it-run-doom); [GUI streaming in Docker (LiveKit)](https://dev.to/sactionek/gui-streaming-in-docker-3i6k)
- Cloudflare Realtime SFU: endpoints do WebRTC to the SFU; **your backend** holds the App Secret, authenticates users/devices, drives HTTPS Connection API (sessions/tracks), and owns who may publish/subscribe/control. Separate managed TURN (`turn.cloudflare.com`) with short-lived credentials generated server-side. — [Cloudflare Realtime SFU](https://developers.cloudflare.com/realtime/sfu/); [Connection API](https://developers.cloudflare.com/realtime/sfu/api/); [TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/); [TURN service](https://developers.cloudflare.com/realtime/turn/)

**Overlay / tunnel alternatives (bypass custom NAT stack)**

- Tailscale: WireGuard mesh, NAT traversal + DERP relays, ACL policy; historically insecure protocols (VNC) ride encrypted under WireGuard. Client required on both ends (unless subnet router). — [Tailscale vs Cloudflare Tunnel guide](https://techfuelhq.com/networking/tailscale-vs-cloudflare-tunnel-2026/); [Tailscale VNC discussion](https://github.com/tailscale/tailscale/issues/6016)
- Cloudflare Tunnel: outbound-only connector; can publish TCP VNC and **render noVNC in the browser** behind Cloudflare Access (IdP). Relayed path; good for clientless access, not peak interactive gaming latency. — [Cloudflare One: browser VNC](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/use-cases/vnc-browser-rendering/); [CF blog: Browser VNC](https://blog.cloudflare.com/browser-vnc-with-zero-trust-rules/)

### Inferences

- **Standard NAT pattern:** never require inbound ports on the Mac for consumer products; dial-out to rendezvous + relay fallback is table stakes (RustDesk, Tailscale, CF Tunnel, WebRTC+TURN all do variants of this).
- **Auth is application-layer:** media SFUs (LiveKit/CF Calls) explicitly do **not** replace your device pairing / session ACL; RustDesk’s licence_key only gates rendezvous use, not end-user identity.
- For a **small Mac-first + phone/web team**, self-hosting HBBS/HBBR or a full Sunshine port map is higher ops burden than buying TURN/SFU (Cloudflare/LiveKit) or piggybacking Tailscale for private fleets.
- Guacamole-style “translate any protocol in the cloud” is excellent for enterprise gateways, poor as a Mac-native low-latency phone remote unless you accept VNC-class quality.

### Gaps

- Public, up-to-date quantitative success rates for RustDesk hole-punch vs relay on Chinese carrier CGNAT were not retrieved in this pass.
- scrcpy’s exact current network modes (ADB reverse, scrcpy-server over TCP) were not re-fetched; treat “USB/ADB-first, low-latency H.264, separate control channel” as the known pattern class rather than a cited implementation detail here.
- Product auth UX of Alma / UU 远程 (QR pairing, account cloud, etc.) lacks primary technical docs in English/Chinese public sources found here.

---

## Where do agent products differ from pure RDP/VNC?

### Takeaway

Pure remotes optimize **human glass-to-glass latency and continuous pixel fidelity**. Agent hybrids optimize a **tool loop** (screenshot → model → click/type → optional approval) and often ship **chat/diff/approval UIs without streaming the desktop at all**. When they do share pixels, sharing is usually secondary (human oversight) or isolated (agent desktop), not the primary control plane.

### Cited Findings

- Anthropic Computer Use: Claude never connects to the desktop; it emits `tool_use` members (`screenshot`, `left_click`, `type`, …); **your app** executes them in a sandbox and returns `tool_result` (images for screenshots). Reference env is Linux Xvfb + window manager, not a Mac GUI session. — [Anthropic Computer Use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Claude Code CLI computer use (macOS research preview): built-in `computer-use` MCP; requires **Accessibility + Screen Recording**; interactive session only; not available with `-p` non-interactive. — [Claude Code computer use](https://code.claude.com/docs/en/computer-use)
- Cursor **Remote Control** for local agents: phone app sees/replies to agents running on your computer; agents stay on-device; computer must stay awake/online; **no desktop pixel stream required** for the chat/control loop. — [Cursor changelog: Remote control for local agents](https://cursor.com/changelog/remote-control-local-agents)
- Cursor Self-Hosted **computer use** vs **desktop sharing**: computer use drives clicks/screenshots via a helper app (macOS) or X11 (Linux); `--share-desktop` is **Linux-only**, uses an **isolated agent desktop** (TigerVNC), optional view vs view-and-control, pixels leave only via the worker’s existing outbound connection, clipboard blocked. — [Cursor: Computer use and desktop sharing](https://cursor.com/docs/cloud-agent/self-hosted/computer-use)
- Cursor docs note macOS 15+ periodically re-confirms Screen Recording (“Allow For One Month”); Screen Recording cannot be silently granted by MDM PPPC—human approval required; Accessibility can often be pre-allowed via profile (with future OS caveats). — same Cursor doc
- LiveKit/agent media docs position AI agents as **subscribers to video tracks** for vision tasks while still using the SFU for human participants—hybrid room, not classic RDP. — [LiveKit media overview](https://docs.livekit.io/transport/media/)

### Inferences

- **Structural difference (standard observation):** RDP/VNC = continuous bidirectional I/O of a display session; agent products = discrete actions + sparse frames + policy/approvals channel. Building“UU 远程 + chat”is two products glued by a host daemon, not one protocol.
- Cursor’s split is instructive for product design: **(A) agent chat/approvals over a signaling relay** can ship without ScreenCaptureKit; **(B) human screen share** is optional and can be a different permission/transport; **(C) agent GUI control** needs Accessibility + Screen Recording even without a phone viewer.
- Jump Desktop + separate agent wrapper remains a viable industry composition: buy battle-tested remote pixels/input, own the agent channel yourself (speculative as a “recommended MVP,” but Jump’s entitlement work shows why remotes are hard).

### Gaps

- No primary engineering post was found documenting Alma/Herdr combining agent chat with their proprietary remote protocol.
- “Cursor remote” phone screen-share of the Mac desktop (true RDP-like) is not what Remote Control documents; third-party blogs still recommend Chrome Remote Desktop for watching the Cursor GUI—treat phone pixel streaming of the IDE as **not** first-class in Cursor’s agent remote story as of the cited changelog/docs.

---

## What must a Mac host daemon own vs a cloud relay?

### Takeaway

**Standard split:** the Mac daemon owns capture, encode, input injection, local TCC/permission UX, session policy enforcement, and device secrets; the cloud owns signaling, authz of who may connect, NAT rendezvous/TURN/SFU, and optionally lossy session fan-out. The cloud should not be the only place that can approve dangerous actions if the threat model is “remote control of my machine.”

### Cited Findings

- Cloudflare Realtime architecture diagram: endpoints ↔ SFU for media/DataChannels; **application backend** holds App Secret, authenticates, calls SFU HTTPS API, and manages application state/permissions. — [Cloudflare Realtime SFU](https://developers.cloudflare.com/realtime/sfu/)
- Guacamole: browser never speaks RDP/VNC; gateway owns auth UI; guacd owns protocol translation to the host’s existing remote-desktop server. — [Guacamole architecture](https://guacamole.apache.org/doc/gug/guacamole-architecture.html)
- RustDesk: rendezvous/relay are replaceable infrastructure; password/2FA/approval and OS capture/input remain on the peer. — [RustDesk security layers](https://deepwiki.com/rustdesk/rustdesk/2.5-security-and-authentication)
- Cursor self-hosted workers: computer-use helper and TCC grants live on the Mac; desktop pixels (Linux share) leave only through the worker’s **outbound** connection—no inbound ports. — [Cursor computer use docs](https://cursor.com/docs/cloud-agent/self-hosted/computer-use)
- Anthropic Computer Use: model provider sees screenshots you upload; execution environment and sandboxing are the integrator’s responsibility. — [Anthropic Computer Use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- LiveKit Docker GUI pattern: container encodes; host-side publisher holds LiveKit credentials so untrusted GUI code never sees network secrets; input validated/rate-limited before XTEST injection. — [GUI streaming in Docker](https://dev.to/sactionek/gui-streaming-in-docker-3i6k)

### Inferences — prose architecture (phone ↔ signaling/relay ↔ Mac daemon)

**Pattern A — WebRTC SFU (LiveKit / Cloudflare Calls-class)**  
Phone/web client authenticates to **your** API → API creates SFU session + short-lived tokens → Mac daemon publishes encoded screen track + subscribes to input DataChannel → SFU forwards media; your API still decides ACL, recording, and whether agent tools may run. Daemon owns SCK/VT/CGEvent; relay owns NAT + fan-out.

**Pattern B — Rendezvous + custom media (RustDesk-class)**  
Both peers register outbound to HBBS → punch or HBBR relay → encrypted stream. Cloud is thin; daemon owns almost everything after connect. Good for self-host; phone clients must speak the custom protocol (or you embed their stack).

**Pattern C — Overlay network + local remote server**  
Tailscale/WireGuard (or CF Tunnel to localhost VNC) makes L3/L4 connectivity; daemon or Apple Screen Sharing speaks VNC/RDP locally. Auth may be split (tailnet ACL + VNC password). Lowest custom NAT code; weakest “beautiful phone UX” unless you still build a client.

**Pattern D — Agent channel without pixels**  
Phone ↔ your relay (WebSocket) ↔ Mac agent daemon (tools, approvals, diffs). Optional second channel for screen share. Matches Cursor Remote Control / coding-agent consoles more than UU 远程。

**Ownership checklist (actionable for small teams)**

| Concern                          | Mac host daemon                    | Cloud relay / API                |
| -------------------------------- | ---------------------------------- | -------------------------------- |
| ScreenCaptureKit / VT encode     | Own                                | No                               |
| CGEvent / AX input               | Own                                | No                               |
| TCC prompts / entitlement        | Own                                | No                               |
| Pairing secret / device key      | Store locally; attest to cloud     | Issue short-lived session tokens |
| NAT traversal                    | Dial out only                      | Rendezvous, TURN, SFU, or DERP   |
| Who may view/control             | Enforce locally too (fail closed)  | Primary ACL UX                   |
| Agent tool execution             | Own                                | Policy/logging optional          |
| Transcript / spend               | Prefer on-device (if coding agent) | Lossy live fan-out only          |
| Recording indicator / privacy UX | Inevitable on Mac                  | Cannot hide                      |

### Gaps

- No single open standard defines “agent approval + remote desktop” wire formats; compositions are product-specific.
- Exact CPU/battery cost of always-on SCK+VT on Apple Silicon laptops under phone-remote duty cycles needs measurement per MVP stack (not found as a published standard figure).

---

## Security / permission gotchas on recent macOS?

### Takeaway

macOS treats screen + input as the highest-risk TCC cluster. A remote+agent host typically needs **Screen Recording and/or Remote Desktop**, **Accessibility** (and sometimes Post Event / Input Monitoring depending on APIs), a **signed GUI session**, and—for unattended commercial remotes—an **Apple-gated entitlement**. MDM cannot silently grant Screen Recording.

### Cited Findings

- HackTricks summarizes TCC services: ListenEvent (Input Monitoring), PostEvent (input injection), ScreenCapture, Accessibility (AXUIElement). Combined, they equal full interactive control. Injection via `CGEventPost`; capture via SCK / legacy APIs. — [HackTricks: Input Monitoring, Screen Capture & Accessibility](https://hacktricks.wiki/en/macos-hardening/macos-security-and-privilege-escalation/macos-security-protections/macos-input-monitoring-screen-capture-accessibility.html)
- Apple forums: prefer `CGEventTap` over IOHID for listening; sandboxed apps get Input Monitoring via `CGPreflightListenEventAccess` / `CGRequestListenEventAccess`; HID device access is separately restricted. — [Apple Developer Forums thread 724608](https://developer.apple.com/forums/thread/724608)
- Practical injection code for remotes documents needing Accessibility (focus/raise windows) + post-event rights for `CGEvent.post` + Screen Recording for capture; non-sandboxed / outside Mac App Store is the usual shipping posture. — [slop-desk InputInjector.swift](https://github.com/aislopware/slop-desk/blob/dc64b6fa/Sources/SlopDeskVideoHost/InputInjector.swift)
- Jump / entitlement path: Sequoia re-auth pain; Persistent Content Capture moves the grant to Remote Desktop privacy pane. — [Jump support](https://support.jumpdesktop.com/hc/en-us/articles/29070118000781-macOS-Sequoia-Screen-Recording-Policies-and-Jump-Desktop-Connect); [entitlement doc](https://sosumi.ai/documentation/bundleresources/entitlements/com.apple.developer.persistent-content-capture)
- Cursor production lessons: permissions bind to **bundle ID + code signature**; granting to Terminal/Cursor app does not help the helper; Screen Recording needs a person; fleet pattern = grant once on template image then clone; macOS 15 monthly re-confirm for direct capture apps. — [Cursor computer use](https://cursor.com/docs/cloud-agent/self-hosted/computer-use)
- Crabfleet: third-party SCK always shows recording indicator; Apple Screen Sharing / ARD exempt; Jump appears exempt via Remote Desktop TCC class + entitlement. — [Crabfleet indicator note](https://docs.crabfleet.ai/screen-recording-indicator.html)
- Capture from headless/SSH-only sessions is unreliable/impossible for SCK without a logged-in GUI session (macrdp-cpp; Cursor “needs signed-in desktop”). — [macrdp-cpp](https://github.com/zx1991/macrdp-cpp); [Cursor docs](https://cursor.com/docs/cloud-agent/self-hosted/computer-use)

### Inferences

- **Standard gotcha list for remotes on Sonoma/Sequoia+:** (1) wrong binary got the TCC grant, (2) no GUI login session, (3) monthly Screen Recording nag without entitlement, (4) recording indicator alarming users, (5) Accessibility vs Input Monitoring confusion for taps, (6) App Store sandbox fighting IOHID/post-event.
- Agent features that auto-click through security dialogs are a **policy landmine**; products should keep human approval for TCC and for high-risk agent tools separate from ordinary remote mouse injection.
- IOHID user-client injection is **not** the mainstream remote path; CGEvent (+ AX for focus) is.

### Gaps

- Whether PostEvent appears as a distinct System Settings toggle on every macOS version vs being folded into Accessibility was not exhaustively version-matrixed here; implementers should preflight on 14/15/26 targets.
- China-region notarization / Developer ID + entitlement approval timelines for small teams are unknown from sources in this pass.

---

## Practical MVP stack options for a small Mac-first + phone/web team?

### Takeaway

For a small team, the lowest-risk MVPs are **(1) agent channel first + optional OS Screen Sharing/Tailscale**, or **(2) WebRTC publish via LiveKit/Cloudflare + SCK/VT host**, or **(3) embed/self-host RustDesk for pixels and own only the agent/approval UX**. Building a custom UDP codec+NAT stack like Sunshine is rarely justified until product-market fit on latency is proven.

### Cited Findings

- WebRTC SFU vendors document exactly the cloud-gaming/remote pattern: HW encode on host, SFU forward, DataChannel controls, backend-owned auth. — [Cloudflare Realtime](https://developers.cloudflare.com/realtime/sfu/); [LiveKit DOOM blog](https://www.livekit.io/blog/yeah-but-can-it-run-doom)
- Selkies shows a middle path: single WebSocket for ops simplicity vs WebRTC when you need UDP/ICE. — [Selkies design](https://docs.selkies.io/latest/design)
- RustDesk proves a complete open remote stack with self-hosted rendezvous/relay and layered auth—usable as embed/baseline, with Mac capture still subject to the same TCC rules. — [RustDesk architecture](https://deepwiki.com/rustdesk/rustdesk/2-architecture-overview)
- Guacamole + CF Tunnel browser VNC prove “ship pixels to a phone browser quickly” at VNC quality with Access policies—not gaming latency. — [Guacamole](https://guacamole.apache.org/doc/gug/guacamole-architecture.html); [CF browser VNC](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/use-cases/vnc-browser-rendering/)
- Cursor/Anthropic show agent-first MVPs that defer continuous streaming. — [Cursor Remote Control](https://cursor.com/changelog/remote-control-local-agents); [Anthropic Computer Use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Overlay option: Tailscale for private mesh + any local remote protocol. — [Tailscale vs CF Tunnel](https://techfuelhq.com/networking/tailscale-vs-cloudflare-tunnel-2026/)

### Inferences — MVP options with trade-offs

| Option                                            | What you build                                                                                                                            | Pros                                                                           | Cons                                                                                       | Practice vs speculative                                             |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| **A. Agent WebSocket relay + no custom RD**       | Phone chat/approvals ↔ your relay ↔ Mac agent daemon (tools). Point users to Apple Screen Sharing / Jump / Tailscale for pixels if needed | Fastest; matches coding-agent products; avoids SCK entitlement fight initially | Not a UU 远程 competitor on pixels; split UX                                               | **Standard** for agent products (Cursor-class)                      |
| **B. SCK+VT host + Cloudflare Calls / LiveKit**   | Daemon publishes H.264; phone uses WebRTC SDK; input on DataChannel; your Workers/API for auth                                            | Phone/web natural; NAT/TURN mostly bought; one outbound from Mac               | SFU hop adds latency vs P2P; still need full TCC story; cost at scale                      | **Standard** cloud-gaming/remote composition                        |
| **C. WebRTC P2P + your signaling + CF TURN only** | Mesh when possible, TURN fallback                                                                                                         | Lower latency when direct                                                      | Harder mobile edge cases; you debug ICE                                                    | **Standard** WebRTC, more eng than B                                |
| **D. Embed RustDesk (or ship their server)**      | Wrap/brand pixels; add agent channel beside it                                                                                            | Mature NAT/auth/relay; self-host possible                                      | Custom protocol on phone; Mac TCC still yours; product differentiation harder; license/ops | **Standard** OSS baseline reuse                                     |
| **E. CF Tunnel / Tailscale + built-in VNC**       | Almost no media code                                                                                                                      | Days not months                                                                | Latency/UX; little control of encode; weak “product” moat                                  | **Standard** IT remote, weak consumer RD                            |
| **F. Sunshine/Moonlight-class custom UDP**        | Full GameStream-like stack on Mac                                                                                                         | Best LAN latency ceiling                                                       | Port maps, weak phone browsers, huge surface                                               | **Standard** for game stream, **poor MVP** for phone/web Mac remote |
| **G. Guacamole gateway in front of Mac VNC**      | HTML5 everywhere                                                                                                                          | Enterprise auth patterns                                                       | Extra hop; VNC quality; still need Mac VNC server                                          | **Standard** gateway, not Mac-native premium RD                     |

**Recommendation framing for Alma/Herdr/UU-class comparison (inference):**  
Consumer Mac remotes win on **unattended reliability + phone UX + NAT invisibility**. Agent hybrids win on **task progress without staring at pixels**. A small team should pick whether v1 is “phone sees Mac” or “phone drives agent on Mac”; combining both on day one doubles TCC, transport, and abuse-surface work.

### Gaps

- Side-by-side latency numbers (ms glass-to-glass) for LiveKit vs RustDesk relay vs Tailscale+VNC on mainland China networks were not available from authoritative public benchmarks in this research pass.
- Commercial terms / ToS constraints of embedding RustDesk or using Cloudflare Calls for continuous desktop streaming should be legal-reviewed (not done here).
- Hardware encode behavior differences across Intel Mac vs Apple Silicon under `RequireHardwareAcceleratedVideoEncoder` need device testing.

---

## Cross-cutting: open-source baselines cheat sheet

### Takeaway

Use baselines as **pattern libraries**, not drop-in Mac+agent products. None of the major OSS remotes are “agent chat + approvals” systems; you glue that yourself.

### Cited Findings

- **RustDesk:** full remote desktop, HBBS/HBBR, password/2FA, hole punch + relay. — sources above
- **Sunshine/Moonlight:** low-latency game stream, many UDP ports, pairing via NVHTTP. — sources above
- **Selkies:** Linux-oriented HTML5 stream; WebSocket default; Mac server “planned.” — [Selkies design](https://docs.selkies.io/latest/design)
- **Guacamole:** HTML5 gateway translating RDP/VNC/SSH. — [Guacamole architecture](https://guacamole.apache.org/doc/gug/guacamole-architecture.html)
- **scrcpy-like pattern (class):** local encode + separate control channel + prefer direct path; historically Android/ADB-centric (detail gap noted above).

### Inferences

- For Mac-first, expect to write or heavily fork the **capture/input** side even if you reuse NAT/relay ideas from RustDesk or media from WebRTC stacks.
- Selkies’ “one port WebSocket” is the closest OSS cousin to “phone browser without TURN,” at the cost of TCP-under-loss behavior.

### Gaps

- Herdr/Alma/UU远程 protocol reverse-engineering and binary analysis were not performed (appropriately out of scope for an architecture landscape note).

# Pharos Client (nsh)

Multi-platform native & web client for **Pharos** (Web, iOS, Android, macOS, Windows, Linux) built with [longbridge/nsh](https://github.com/longbridge/nsh).

Connects to the main Pharos control plane (`/ws?role=web`) and surfaces the autonomous fleet experience:

- **Needs You inbox**: cross-device aggregation of waiting tool approvals and fleet choice cards with inline one-tap actions
- **Devices & Sessions**: live status across every connected machine
- **New Goal dispatch**: explicit agent harness selection + Fleet Goal mode
- **Session feed**: real-time event stream with approval / choice-card composer takeover
- **Cross-platform auth**: `HttpOnly` cookie on web targets; signed `v1.` session via `Authorization: Bearer` on native hosts (iOS / Android / Desktop)

## Develop & Test

```bash
# Typecheck and headless UI / unit tests
nsh check apps/client-nsh
nsh test apps/client-nsh

# Run locally (defaults to AppKit on macOS, GTK on Linux, Win32 on Windows)
nsh run apps/client-nsh

# Run in browser
nsh run apps/client-nsh --target web
```

## Package for All 6 Platforms

```bash
nsh package --target web           apps/client-nsh   # Static site (index.html + hashed assets)
nsh package --target macos         apps/client-nsh   # macOS .app
nsh package --target windows       apps/client-nsh   # Windows .exe + .zip
nsh package --target linux         apps/client-nsh   # Linux GTK runner + .desktop + .tar.gz
nsh package --target android       apps/client-nsh   # Android .apk
nsh package --target ios-simulator apps/client-nsh   # iOS Simulator .app (use --target ios with --sign/--profile for .ipa)
```

Artifacts are written to `apps/client-nsh/.nsh/out/` by default (pass `-o <dir>` to override).

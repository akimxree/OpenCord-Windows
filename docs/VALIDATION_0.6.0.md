# OpenCord Windows 0.6.0 — validation

**Review date:** 2027-01-01. This records the release-candidate checks, not publication, signing, CI completion, or production deployment. Source under review: Windows candidate `bb4e30802736d2b99d9fc56d04117246d68c6c94`; its runtime and regression sources match the tested `03fb0768fac9b266c75a4773db02bc98d6612ca6` tree (the difference is the synthetic screenshot assets). Shared backend source reviewed separately at `393b368`.

## Windows client evidence

| Check | Result |
| --- | --- |
| TypeScript typecheck and Vite production build | Pass on the final runtime source |
| `test:ui:060` | 296 checks: theme 22, presence privacy 15, header avatars 40, account footer 48, stationary rail/action icons 87, live-message/call motion 32, visible surface/profile motion 52 |
| `test:ui:views`, `test:ui:054` | 14 and 89 passes, respectively |
| `test:ui:call` | 56 passes; two-peer synthetic WebRTC call/share, permissions, remote-session gates, camera/microphone/screen lifecycle and no browser errors |
| `test:ui:052` | Responsive visual checks at compact, standard and expanded sizes, Russian/English: no reported findings |
| Startup size geometry | 3 native pure-function tests passed in the sizing patch; monitored work-area/DPI clamping tested against small and high-DPI displays |
| Real Windows QA | 1440 × 900 startup; eight visible transitions measured from opacity 0.06 and 8 px offset to opacity 1 and zero offset in 220 ms; avatar/name opens the peer profile; exactly one chat-details information icon. Earlier live-message QA measured 150 ms on four sends/receives each. The maintainer visually accepted the final interface. |

These are 455 counted final-runtime browser checks plus the responsive visual suite. The browser fixtures use synthetic Tauri IPC and synthetic capture sources; they are not a claim that every physical device or network was exercised. The final surface test captured actual animation start/end and naturally sampled frames, checked rapid back cleanup, keyboard focus, reduced motion, fixed rail/composer/call-dock geometry and no per-message animation on history reload.

Earlier pre-polish candidate regression: full legacy UI suite 204 checks, 0.5.0/0.5.1 regressions 16/10, community protocol/admission/selection/voice/devices/member/file tests 127, and remote-session gate passed. One manual WebRTC DataChannel fixture timed out initially and its 29 device checks passed on retry; direct STUN-only community connectivity is network-dependent. These earlier suite results are not mislabeled as fresh runs on the final source.

## Backend and dependency evidence

- Shared server source: 43 local Rust tests (41 library + 2 binary), including an ephemeral FCM RS256 assertion independently verified with its generated public key and canonical DND push suppression. Linux QA release library 41/41 and binary successfully built. No real Firebase token or delivery was used in those tests.
- Isolated PostgreSQL + authenticated HTTP/WebSocket presence privacy integration: 18/18 passed after the FCM change, including authoritative Invisible last-seen redaction and ordinary presence behavior.
- Standard npm advisory audit reported zero known advisories among 99 dependencies at review time. This is not a guarantee of security. Target-specific Rust graph review excluded the flagged optional/native dependencies from the supported Windows/Android targets; Chrono and unsafe-libyaml maintenance notices have no patched versions. Track upstream maintenance separately. The FCM provider change has its own server lockfile and target audit.
- No new claim of end-to-end cryptographic anonymity: the server still sees routing/relationship metadata, public profile data, sizes, timestamps and other documented metadata. See [security model](SECURITY_MODEL.md).

## Limitations and remaining release gates

- Physical Windows layout/motion/profile QA is verified; physical microphone, camera and actual FCM delivery were not exercised in this release. Synthetic media permission, call, screen and cleanup checks passed. No clean physical installation/uninstall claim is made here.
- The real, signed 0.6.0 installer and release manifest must be independently verified against the exact approved source and original signing identity. Windows Authenticode signing is separate and is not included in the existing packaging model.
- GitHub CI/installer validation, final release assets and their hashes, signed manifest, publication verification, and backend production deployment/health checks are tracked in [release checklist](RELEASE_CHECKLIST.md) and [release engineering](RELEASING.md). Do not infer completion from this candidate report.

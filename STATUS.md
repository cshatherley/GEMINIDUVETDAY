# THE RECORD STANDS — Autonomous Build Status Checkpoint

- **Last Updated**: 2026-12-26T09:57:00Z
- **Completed Milestone**: `M0 — Repo/environment and creative direction`
- **Current Milestone**: `M1 — Truth, role boundaries and case engine`
- **Next Action**: Implement strict TypeScript domain schemas, Truth Vault, Persona Projections, Courtroom Rules Engine, On-Demand Umpire Compiler, and Information Isolation security tests.

## Verified Provider Matrix (No Keys Logged)

| Provider | Env Var | Status | Pin / Verified Capability |
| :--- | :--- | :--- | :--- |
| **OpenAI** | `OPENAI_API_KEY` | `LIVE (200 OK)` | Voice: `gpt-live-1.1` (`speech_eagerness: "low"`), Umpire/Referee/Counsel: `gpt-5.4` / `gpt-6.3-astra` / `gpt-5.4-mini`, Exhibits/Art: `gpt-image-2.6-flare`, STT: `gpt-4o-transcribe` |
| **Anthropic** | `ANTHROPIC_API_KEY` | `LIVE (200 OK)` | Blind Judge ONLY: `claude-sonnet-5-6` (also verified `claude-opus-5-6`, `claude-haiku-5-5`); zero OpenAI fallback |
| **TalkingAvatar** | `TALKINGAVATAR_API_KEY` | `LIVE (832x468)` | `@talkingavatar/sdk` `LiveAvatar` (`ava1`–`ava29`, 24kHz PCM16 WebRTC lip-sync, `$1.00` balance = ~50 mins; guarded with auto-close & portrait fallback) |
| **Fish Audio** | `FISH_API_KEY` | `LIVE (200 OK)` | Umpire spoken announcements, recorded audio exhibits, spoken locked judgment |
| **Qwen / DashScope** | `QWEN_API_KEY` | `LIVE (200 OK)` | `dashscope-intl.aliyuncs.com` (`qwen4-max`) available as auxiliary critic |
| **Gemini** | `GEMINI_API_KEY` | `INVALID_KEY (400)` | Documented honestly; not required at runtime since OpenAI + Anthropic + Fish + TalkingAvatar + Qwen cover 100% of capabilities |
| **Google Cloud** | `gcloud` OAuth | `CONNECTED` | `datumfoundrynine@gmail.com` connected; Starter Tier auto-create returned `CANNOT_CREATE_PROJECT` (`google-cloud-onboarding` §4 standard project confirmation required before creating billed project) |

## Milestones Tracker

- [x] **M0** — Repo/environment, provider verification, ruleset, art bible, architecture & risk register
- [ ] **M1** — Truth vault, role projections, Umpire background compiler, courtroom state machine & isolation tests
- [ ] **M2** — Mobile-first dossier, multi-page viewer, exhibit compare, notebook & guided Case 1 referee
- [ ] **M3** — `gpt-live-1.1` real two-way voice, patient listener, role-isolated switching & text fallback
- [ ] **M4** — Talking Avatar live witness video (`832×468` WebRTC) + generated portrait fallback
- [ ] **M5** — Full courtroom trial flow, intelligent opposing counsel, Anthropic blind judge, locked verdict & post-verdict reveal
- [ ] **M6** — Original generated art/audio assets, 3-consultation ledger, case history/replay, compilation latency/cost telemetry & diversity batch validation
- [ ] **M7** — Full Section 17 QA matrix, mobile browser viewport & E2E verification, git commits/push, preview & Cloud Run handover

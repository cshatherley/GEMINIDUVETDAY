# THE RECORD STANDS — Autonomous Build Checkpoint & Handover Status
**Last Updated**: 26 December 2026 (`11:20 UTC`)
**Completed Milestone**: **M0 through M7 — COMPLETE**
**Next Action**: Ready for Chris's Android mobile playtest (local cloud preview active on port `8080`; one-command Cloud Run HTTPS deploy ready pending standard billed GCP project confirmation).

---

## 1. Milestone Checklist
- [x] **M0 — Repo/environment & creative direction**: Verified provider availability securely; established *THE RECORD STANDS* (*High Court of Assize of New Albion*), 6-section Assize Code, art bible, and 7-domain security architecture (`docs/ARCHITECTURE_AND_BIBLE.md`).
- [x] **M1 — Truth, role boundaries & case engine**: Implemented immutable SHA-256 `truth_vault`, `persona_vault`, `opposing_vault`, `cases_public`, `verdicts_locked`, narrow projections, Assize Code engine, and `M1.1–M1.5` isolation & 3-consultation transactional tests (`5/5 PASS`).
- [x] **M2 — Mobile dossier & playable preparation**: Built Android-portrait-first (`360px+` & `844×390` landscape) UI in Vanilla CSS & TypeScript—searchable Vellum Dossier, multi-page reader, photo zoom, Compare A/B board, argument-tagged Pin Note modal, Private Notebook, and Case 1 Senior Clerk Guided Apprenticeship.
- [x] **M3 — Genuine conversational interaction**: Wired pinned `gpt-live-1.1` (`speech_eagerness: "low"`) over `/ws/voice` with 100ms full-duplex patient-listener silence pacer, Hold-to-Speak (PTT), barge-in interruption, live `show_exhibit`, bounded STT typo correction, and text fallback.
- [x] **M4 — Live witness face**: Integrated `@talkingavatar/sdk` (`LiveAvatar` + `LiveAvatarView` `832×468` @ 25fps WebRTC) lip-syncing `gpt-live-1.1` PCM16 audio inline in the Witness Box (`~2.5s` startup, `~82ms` speech delta) with matched WebP portrait + Web Audio fallback.
- [x] **M5 — Full courtroom**: Implemented Opening Address, Witness Direct/Cross-Examination, Opposing KC cross & challenges, formal Exhibit Admission (`Assize Code §§ 2–3`), Objections & Bench Rulings (`§ 4`), spoken Final Closing Speech (`ADVOCACY_NOT_EVIDENCE`), isolated **Anthropic `claude-sonnet-5-6`** Blind Judge, immutable verdict lock, and post-lock Truth Vault comparison.
- [x] **M6 — Cases & production quality**: Verified fresh on-demand Umpire compilation (`M6.1–M6.2`: `2/2 PASS`, ~4.2–4.4 min full-media builds), bespoke 16:9 scene plates, `gpt-image-2.6-flare` exhibit photos with continuity guard, Fish Audio voice synthesis, Replay with Role Switch, and **20-case live-LLM diversity batch audit** (20/20 unique `truthHash`es across all 12 domains and 6 topologies).
- [x] **M7 — QA & secure phone delivery**: Passed `M7.1–M7.4` live provider & outage tests (`4/4 PASS`), completed 78-step mobile browser E2E playtest & 6/6 layout polish re-verification (`0` console errors, `0` horizontal overflow across `390×844`, `360×800`, and `844×390`), verified idempotent `/home/antigravity/env-setup.sh`, and documented launch & Cloud Run HTTPS deployment.

---

## 2. Authorized Provider Status (Zero Keys Logged)
| Service | Status | Pinned Model / Endpoint | Notes |
| :--- | :---: | :--- | :--- |
| **OpenAI** | `ACTIVE (200)` | `gpt-live-1.1` (`low` eagerness), `gpt-5.4`, `gpt-5.4-mini`, `gpt-image-2.6-flare`, `gpt-4o-transcribe` | Umpire, Referee, Live Voice, Witnesses, Opposing KC, Exhibit Art |
| **Anthropic** | `ACTIVE (200)` | `claude-sonnet-5-6` (`max_tokens: 16000`) | **Strictly Isolated Blind Judge ONLY** (`503` pause if unavailable; zero OpenAI fallback) |
| **Talking Avatar** | `ACTIVE (200)` | `@talkingavatar/sdk` (`832×468` @ 25fps WebRTC, `ava1`–`ava28`) | `~$0.99+` of `$1.00` balance preserved (~49 mins live video remaining) |
| **Fish Audio** | `ACTIVE (200)` | `https://api.fish.audio/v1/tts` | Umpire greeting, recorded audio exhibits, spoken speeches/verdicts |
| **Qwen** | `ACTIVE (200)` | `qwen4-max` (`dashscope-intl.aliyuncs.com`) | Optional secondary consistency critic |
| **Gemini API** | `UNAVAILABLE (400)` | — | `GEMINI_API_KEY` invalid in env; zero runtime dependency |

---

## 3. Observed Cost & Performance Telemetry
- **Full-Media Fresh `New Game` Compilation (`gpt-5.4` + 2 `gpt-image-2.6-flare` plates + Fish Audio)**: `250.6s – 263.9s` (~4.3 min), `~$0.26 – $0.28` per fresh case.
- **Total R&D QA & 20-Case Validation Batch Spend**: `~$3.85` OpenAI + `~$0.18` Anthropic + `< $0.01` TalkingAvatar.
- **Client Production Bundle Size**: `29.65 kB` JS gzipped + `4.19 kB` CSS gzipped (`dist/client`).

---

## 4. Run & Test Commands
```bash
# Idempotent environment setup & build
bash /home/antigravity/env-setup.sh

# Fast security isolation & engine tests + live provider E2E suite
npm run test:m1
npm run test:m7

# Full test matrix (includes 2 fresh ~4.3m full-media Umpire compilations)
npm test

# Start production server on port 8080
npm start
```

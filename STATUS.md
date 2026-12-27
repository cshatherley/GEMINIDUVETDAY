# THE RECORD STANDS — Autonomous Build Checkpoint & Handover Status
**Last Updated**: 27 December 2026 (`20:05 UTC`)
**Completed Milestone**: **M0 through M13 (First Playtest Fixes: Complete Multi-Part Answers, Signed Statement Memory, 5-Part Anti-Capitulation Profiles, Persistent Shown Exhibits, Live Voice Put-Exhibit Drawer, Spoken Stage-Direction Stripping, Fish Live 3 Verbatim Audio Alignment, One-Tap Copy Controls, Atomic Witness Switching & Programmatic Documentary Exhibit Plates) — COMPLETE**
**Live HTTPS Cloud Run URLs**:
- **Custom Free `.cloud.run` URL**: `https://the-record-stands.cloud.run`
- **Default Cloud Run URL**: `https://the-record-stands-df4gyua6ra-ue.a.run.app` (GCP Project `df9-duvet-day-2026`, `us-east1`, Chambers Passcode protected)

---

## 1. Milestone Checklist
- [x] **M0 — Repo/environment & creative direction**: Verified provider availability securely; established *THE RECORD STANDS* (*High Court of Assize of New Albion*), 6-section Assize Code, art bible, and 7-domain security architecture (`docs/ARCHITECTURE_AND_BIBLE.md`).
- [x] **M1 — Truth, role boundaries & case engine**: Implemented immutable SHA-256 `truth_vault`, `persona_vault`, `opposing_vault`, `cases_public`, `verdicts_locked`, narrow projections, Assize Code engine, and `M1.1–M1.5` isolation & 3-consultation transactional tests (`5/5 PASS`).
- [x] **M2 — Mobile dossier & playable preparation**: Built Android-portrait-first (`360px+` & `844×390` landscape) UI in Vanilla CSS & TypeScript—searchable Vellum Dossier, multi-page reader, photo zoom, Compare A/B board, argument-tagged Pin Note modal, Private Notebook, and Case 1 Senior Clerk Guided Apprenticeship.
- [x] **M3 — Genuine conversational interaction**: Wired pinned `gpt-live-1.1` (`speech_eagerness: "low"`) over `/ws/voice` with 100ms full-duplex patient-listener silence pacer, Hold-to-Speak (PTT), barge-in interruption, live `show_exhibit`, bounded STT typo correction, and text fallback.
- [x] **M4 — Live witness face**: Integrated `@talkingavatar/sdk` (`LiveAvatar` + `LiveAvatarView` `832×468` @ 25fps WebRTC) lip-syncing 24 kHz PCM16 audio inline in the Witness Box (`~2.5s` startup, `~82ms` speech delta) with matched WebP portrait + Web Audio fallback.
- [x] **M5 — Full courtroom**: Implemented Opening Address, Witness Direct/Cross-Examination, Opposing KC cross & challenges, formal Exhibit Admission (`Assize Code §§ 2–3`), Objections & Bench Rulings (`§ 4`), spoken Final Closing Speech (`ADVOCACY_NOT_EVIDENCE`), isolated **Anthropic `claude-sonnet-5-6`** Blind Judge, immutable verdict lock, and post-lock Truth Vault comparison.
- [x] **M6 — Cases & production quality**: Verified fresh on-demand Umpire compilation (`M6.1–M6.2`: `2/2 PASS`, ~4.2–4.4 min full-media builds), bespoke 16:9 scene plates, `gpt-image-2.6-flare` exhibit photos with continuity guard, Fish Audio voice synthesis, Replay with Role Switch, and **20-case live-LLM diversity batch audit** (`20/20` unique `truthHash`es across all 12 domains and 6 topologies).
- [x] **M7 — QA & secure phone delivery**: Passed `M7.1–M7.4` live provider & outage tests (`4/4 PASS`), completed 78-step mobile browser E2E playtest & 6/6 layout polish re-verification (`0` console errors, `0` horizontal overflow across `390×844`, `360×800`, and `844×390`), and deployed live to Google Cloud Run (`df9-duvet-day-2026`, Firestore Standard `the-record-stands-db`).
- [x] **M8 — Fish Audio Live 3 + Claude Full-Duplex Integration**: Verified `$338.44 USD` eligible Fish Audio API credits and `186 ms` `wss://api.fish.audio/v1/duplex/converse` handshake; integrated **Fish Live 3 + Claude (`claude-haiku-5-5` / `claude-sonnet-5-6`) + Fish `transcribe-2-pro` STT** as the default live voice & reasoning engine (`$0.00` OpenAI voice/text burn), mapped 12 verified Fish Live 3 character voice presets collision-free across cast roles, retained **OpenAI GPT-Live-1.1** as a 1-tap selectable alternative in the mobile UI, preserved 100% Blind Judge isolation, and passed surgical `M8.1–M8.2` live verification (`2/2 PASS`, `<$0.004` total test cost).
- [x] **M9 — Mobile Playtest Hotfix & Free `.cloud.run` Domain**: Fixed Stage-2 `max_tokens` truncation via `22,000` streaming budget, native `json_schema` Structured Outputs, split Stage-2A/2B checkpoints, and 3-attempt bounded recovery; fixed Chief Clerk audio via Fish `s3-pro`, lock-protected atomic `.tmp` + `rename` Firestore rehydration, HTTP 206 byte ranges, Web Audio decoding, and `<audio data-preserve-audio>` DOM preservation (`M9.1–M9.3`: `3/3 PASS`); provisioned custom HTTPS URL `https://the-record-stands.cloud.run`.
- [x] **M10 — Post-Case Legal Performance Scoring, Developer Debug Mode & Encrypted Key Rotation**: Built 5-pillar `0–100` Legal Craft Scorecard (`server/domains/reveal/post-verdict.ts`) calculated strictly independently of trial win/loss, surfacing concrete strengths, mistakes, missed evidence/contradictions/questioning angles, Judge evidentiary weight analysis, and 4-part witness epistemic breakdowns; built cryptographically gated Developer Debug Mode (`/api/dev/*`, `server/domains/dev-tools/`) displaying pre-verdict immutable ground truth, exact raw witness system prompts, epistemic blind spots ("Information Witness Must Not Know"), deterministic `<2ms` sealed-ledger Live Testimony Auditor separating intentional gameplay lies & mistaken beliefs from AI hallucinations & character drift, and API spend by Provider, Agent, and Stage; upgraded encrypted AES-256-GCM runtime key rotation & spend-baseline reset (`FISH_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) without wiping existing keys. Passed `M10.1–M10.3` (`3/3 PASS`), `M1.1–M1.5` (`5/5 PASS`), and `390×844` mobile browser E2E verification of both modes (`0` horizontal overflow).
- [x] **M11 — Mobile Interview & Cross-Examination Preparation Scratchpad**: Added collapsible 3-tab Counsel Interview Pad (`client/interview-scratchpad-ui.ts`) directly inside the live witness `Speak` screen with zero interruption to active microphone or TalkingAvatar WebRTC streams: (1) **Prepared Questions** (per-witness checklists, multi-line batch paste, 1-tap tick-off as asked), (2) **Pinned Evidence** (instant access to all pinned notes + 1-tap inline verbatim document wording & timestamps without leaving the interview), and (3) **Live Notes** (timestamped contradiction/admission jotter + quiet auto-saving per-witness rough pad). Implemented 100% backward-compatible `PlayerNotebook` persistence preserving existing in-progress briefs, reviewed documents, pinned notes, sessions, and cost records (`M11.1`: `1/1 PASS` + `390×844` mobile reload verification).
- [x] **M12 — Cross-Device Case Continuity, Persistent Case Library & Docket Reference IDs**: Unified passcode-authenticated phone, tablet, PC, and `.cloud.run`/`.a.run.app` domain-alias sessions onto a deterministic Primary Chambers Account (`chambers_<hmac>`, automatically upgrading pre-M12 browser-local `counsel_<hex>` tokens so existing active briefs like *R v. Marchbank* appear immediately on PC without clearing storage); added named multi-player `@Handle` + scrypt-verified passphrase accounts (`player_accounts` / `player_account_links`); assigned every case a deterministic unambiguous Crockford Base32 Docket Reference Recovery ID (`ALB-XXXX-XXXX`) for 1-tap copy & cross-device linking; and built the Persistent Case Library (`client/case-library-ui.ts`) with **`Resume Case`**, **`New Case`**, and **`Completed`** tabs (`M12.1–M12.3`: `2/2 PASS` + Desktop `1280×800` & Mobile `390×844` browser E2E verified).
- [x] **M13 — First Playtest Fixes (Items 1–10 + Additions A, B, C)**: Fixed mid-sentence answer truncation (`1,050`/`1,250` token budgets + automatic sentence-completion continuation); injected each witness's own verbatim signed statements/reports (`findWitnessOwnSignedOrAuthoredDocuments`) and full Stage-4 dossier context; built 5-part structured epistemic profiles with anti-capitulation guards against repeated/leading pressure; persisted full verbatim shown exhibits across voice, text, and reopened sessions (`buildFreshLivePersonaContext` + `collectAllShownExhibitsForCharacter`) with exact timestamp fidelity and prior-vs-learned distinction; added mobile live-voice **"Put Exhibit to Witness"** drawer (`show_exhibit` spoken acknowledgement without disconnecting `/ws/voice` or auto-admitting courtroom evidence); stripped `*stage directions*` from live speech while styling `<em class="stage-direction-cue">` in transcripts; eliminated Fish `Jonah` unscripted `"Yeah, no"` pre-rolls (`own_speech: 'quiet', backchannel: false`, 100% WAV-to-transcript alignment); added 1-tap `📋 Copy` controls + fallback modal across all 8 game surfaces (`client/copy-utils.ts`); fixed witness-switching stale speaker/caption/avatar state (`switchActiveCharacter`); and built deterministic programmatic SVG rendering for text-critical documentary exhibits (receipts, signing books, registers) on new cases (`server/domains/umpire/documentary-renderer.ts`) while preserving existing live cases untouched (`M13.1–M13.5`: `5/5 PASS` + live isolated Fish Live 3 Duplex & `390×844` mobile browser E2E verified).

---

## 2. Authorized Provider Status (Zero Keys Logged)
| Service | Status | Pinned Model / Endpoint | Notes |
| :--- | :---: | :--- | :--- |
| **Fish Audio** | `ACTIVE (200)` | `live-3` (`$1.00/hr` Duplex), `transcribe-2-pro` (`$0.06/hr` STT), `s3-pro` TTS | **Default Live Voice & STT** (`$338.44 USD` verified API credit balance; 12 preset character voices) |
| **Anthropic (Characters / Umpire)** | `ACTIVE (200)` | `claude-haiku-5-5` (`thinking: disabled`), `claude-sonnet-5-6` (`effort: low`) | **Default Witness, Referee, Opposing KC & Umpire Reasoning** (`server/domains/voice/claude-nonjudge-client.ts`) |
| **Anthropic (Blind Judge)** | `ACTIVE (200)` | `claude-sonnet-5-6` (`max_tokens: 16000`) | **Strictly Isolated Blind Judge ONLY** (`server/domains/judge/anthropic-judge.ts`; zero shared context) |
| **OpenAI** | `ACTIVE (200)` | `gpt-live-1.1` (`low` eagerness), `gpt-5.4`, `gpt-5.4-mini`, `gpt-image-2.6-flare`, `gpt-4o-transcribe` | **1-Tap Selectable Engine Alternative** (`OPENAI_LIVE`) + optional `gpt-image-2.6-flare` exhibit plates |
| **Talking Avatar** | `ACTIVE (200)` | `@talkingavatar/sdk` (`832×468` @ 25fps WebRTC, `ava1`–`ava28`) | Compatible with BOTH `Fish Live 3 + Claude` and `OpenAI GPT-Live-1.1` 24 kHz PCM16 streams (`~$0.99` balance preserved) |
| **Qwen** | `ACTIVE (200)` | `qwen4-max` (`dashscope-intl.aliyuncs.com`) | Optional secondary consistency critic |
| **Gemini API** | `UNAVAILABLE (400)` | — | `GEMINI_API_KEY` invalid in env; zero runtime dependency |

---

## 3. Observed Cost & Performance Telemetry
- **Fish Live 3 + Claude Live Duplex Turn (`M8.2`)**: `186 ms` Fish `reply.started` TTS handshake; `1,169 ms` full end-to-end Claude (`claude-haiku-5-5`) persona + exhibit reasoning to first audible 24 kHz PCM16 audio chunk (`$1.00/session-hr` Fish + `$1/$5` per M tokens Haiku = `$0.00` OpenAI voice/text spend).
- **Full-Media Fresh `New Game` Compilation**: `~250s – 264s` (~4.3 min); `FISH_CLAUDE` mode shifts Umpire LLM stages onto Anthropic `claude-sonnet-5-6` (`output_config: { effort: 'low' }`), reserving OpenAI strictly for the 2 photographic exhibit plates (`~$0.08/case`, with automatic SVG diagram fallback if OpenAI reaches `$0`).
- **Client Production Bundle Size**: `30.60 kB` JS gzipped + `4.19 kB` CSS gzipped (`dist/client`).

---

## 4. Run & Test Commands
```bash
# Idempotent environment setup & build
bash /home/antigravity/env-setup.sh

# Fast deterministic security isolation & engine tests ($0.00 spend)
npm run test:m1

# Surgical live Fish Live 3 + Claude Duplex & Fish STT verification (<$0.004 spend, $0.00 OpenAI)
npm run test:m8

# Start production server on port 8080
npm start
```

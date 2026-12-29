# THE RECORD STANDS
### *Advocacy, Live Cross-Examination & The Blind Bench*
**DF9 Labs / Datum Foundry Nine — Gemini Duvet Day Creative R&D Release (26 December 2026)**

> *"Work of original interactive fiction · High Court of Assize of New Albion · No real cases, persons, or legal advice."*

**THE RECORD STANDS** is a serious, mobile-first 2D interactive courtroom drama designed for Android Chrome portrait play (and responsive landscape/desktop). You act as Crown or Defence Counsel in Old St. Jude’s Sessions House. Every **New Game** dispatches a durable server-side **Umpire** background compiler to construct a genuinely fresh factual truth ledger, disclosure bundle (including plausible red herrings, technical limits, generated photographic plates, and spoken audio exhibits), role-scoped witness memories, and **Talking Avatar** live faces—before arguing your case via two-way live microphone (**Fish Audio Live 3 + Claude** full-duplex by default, with **OpenAI `gpt-live-1.1`** selectable in 1 tap) before an architecturally blind **Anthropic** Judge (`claude-sonnet-5-6`) who sees **only** the closed Admitted Court Record.

---

## 1. Security Domains & Blind-Judge Information Architecture

```mermaid
flowchart TD
    subgraph Construction ["Domain 1: Umpire Case Compiler (Claude Sonnet 5.6 or OpenAI gpt-5.4)"]
        Umpire["Async Background Job (/api/umpire/new-game)"]
        Media["Scoped Exhibit Media (gpt-image-2.6-flare + Fish Audio s3-pro)"]
        Validator["Causal, Provenance & Anti-Spoiler Validator"]
    end

    subgraph Sealed ["Sealed Truth Vault (Write-Once SHA-256)"]
        Truth["CanonicalTruthPrivate (truth_vault)"]
    end

    subgraph Scoped ["Role-Scoped Gameplay Domains"]
        Persona["Domain 2: Individual Witness Memory (persona_vault)"]
        Opp["Opposing Counsel Disclosed Brief (opposing_vault)"]
        Public["Domain 3: Player Dossier & Private Notebook (cases_public)"]
        Referee["Domain 4: Senior Clerk Referee (Guided Case 1 / 3 Consults Case 2+)"]
    end

    subgraph Court ["Domain 5: Authoritative Court Record"]
        Record["CourtRecordProjection (Admitted Exhibits + Non-Struck Sworn Testimony + Advocacy Tag)"]
    end

    subgraph BlindJudge ["Domain 6: Independent Blind Judge (ISOLATED ANTHROPIC ADAPTER ONLY)"]
        Anthropic["Anthropic claude-sonnet-5-6 (Zero Shared Context / Zero OpenAI Fallback / Zero Truth Access)"]
        Locked["Immutable VerdictLocked (verdicts_locked)"]
    end

    subgraph PostTrial ["Domain 7: Post-Verdict Analyst"]
        Reveal["PostVerdictReveal (/api/cases/:id/reveal — Hard-Blocked 403 Until VerdictLocked)"]
    end

    Umpire --> Media --> Validator
    Validator -->|"Seal once before play"| Truth
    Validator --> Persona
    Validator --> Opp
    Validator --> Public
    Public --> Referee
    Public -->|"Formal Exhibit Admission & Sworn Turns"| Record
    Persona -->|"Fish Live 3 + Claude (or GPT-Live-1.1) + TalkingAvatar 832x468"| Record
    Opp -->|"Direct/Cross, Objections & Closing"| Record
    Record -->|"JudgeSessionInput ONLY"| Anthropic
    Anthropic -->|"Citation Audit & Commit"| Locked
    Locked -->|"Unlocks gate"| Reveal
    Truth -.->|"Read ONLY after VerdictLocked exists"| Reveal
```

### Non-Negotiable Architectural Guarantees
1. **Mandatory Provider & Context Separation**: `server/domains/judge/anthropic-judge.ts` imports **only** `@anthropic-ai/sdk` and public projection schemas—never `openai`, `truth-vault`, `umpire`, `claude-nonjudge-client`, or `fish-live3-bridge`. It creates a fresh stateless judgment request containing **only** `JudgeSessionInput`. If `ANTHROPIC_API_KEY` is unavailable, `/api/cases/:id/verdict` pauses safely with HTTP `503 JUDGE_ANTHROPIC_UNAVAILABLE` (`recoverable: true`).
2. **Selectable Full-Duplex Voice & Reasoning Engine (`FISH_CLAUDE` vs `OPENAI_LIVE`)**:
   - **`Fish Live 3 + Claude` (Default when Fish + Anthropic keys are present)**: Streams 24 kHz `pcm_s16le` caller audio into Fish Audio Live 3 (`wss://api.fish.audio/v1/duplex/converse` at `$1.00/session-hr`) with speculative `turn.eager` head-start, `turn.resumed` patience when Counsel pauses to read exhibits, 12 collision-free official Fish Live 3 character voice presets (`Clara`, `Nora`, `Harper`, `Patricia`, `Maddie`, `Brianna`, `Owen`, `Marco`, `Milo`, `Jonah`, `Ethan`, `Tyler`), `claude-haiku-5-5` character/referee/opposing counsel reasoning, `claude-sonnet-5-6` Umpire compilation, and `Fish transcribe-2-pro` (`$0.06/hr`) monologue transcription—recording strictly `reply.done.heard_text` into `courtEngine`.
   - **`OpenAI GPT-Live-1.1` (1-Tap Selectable Alternative)**: Switch anytime on Arrival, in the `🎙 Speak` voice deck, or in `Audio & Vault` to use `gpt-live-1.1` (`speech_eagerness: "low"` + 100ms patient guard) and `gpt-5.4` / `gpt-5.4-mini`.
3. **Fresh On-Demand Compilation on Every New Game**: `POST /api/umpire/new-game` never selects from an archive or QA fixture (`qa_fixture_only_*` IDs are hard-rejected with `403` on gameplay endpoints). Case 1 compiles fresh under Guided Apprenticeship constraints; Case 2+ compiles fresh across 12 distinct legal domains and 6 truth-vs-proof topologies with **exactly 3 transactional investigative consultations**.
4. **Opaque Asset Provenance**: All generated photographic exhibits and spoken recordings use SHA-256 content-hashed filenames (`exhibit_<hash>.jpg`, `audio_<hash>.mp3`) so browser network panels never leak relevance or guilt.

---

## 2. Provider Keys & Pinned Models

Copy `.env.example` to `.env` on the server (never exposed to browser bundles):

| Variable | Role in Architecture | Verified Model / Transport |
| :--- | :--- | :--- |
| `FISH_API_KEY` *(Recommended Default)* | Full-duplex Fish Live 3 witness voice, `transcribe-2-pro` monologue STT, Umpire/Exhibit/Judge TTS | `live-3` (`wss://api.fish.audio/v1/duplex/converse`), `transcribe-2-pro`, `s3-pro` |
| `ANTHROPIC_API_KEY` *(Required)* | Isolated Blind Presiding Judge (`claude-sonnet-5-6`) + Non-Judge Character/Umpire reasoning in `FISH_CLAUDE` mode | `claude-sonnet-5-6` & `claude-haiku-5-5` |
| `OPENAI_API_KEY` *(Selectable Engine + Exhibit Art)* | 1-tap selectable `gpt-live-1.1` + `gpt-5.4` alternative engine, plus `gpt-image-2.6-flare` exhibit plates (with SVG fallback) | `gpt-live-1.1` (`speech_eagerness: "low"`), `gpt-5.4`, `gpt-5.4-mini`, `gpt-image-2.6-flare`, `gpt-4o-transcribe` |
| `TALKINGAVATAR_API_KEY` *(Recommended)* | Live 25fps WebRTC witness face (`832×468`) lip-syncing 24 kHz PCM16 audio from either `Fish Live 3` or `gpt-live-1.1` | `@talkingavatar/sdk` (`ava1`–`ava28` realistic cast + WebP portrait fallback) |
| `QWEN_API_KEY` *(Optional)* | Independent secondary diversity/consistency critic | `qwen4-max` (`dashscope-intl.aliyuncs.com`) |
| `ACCESS_PASSCODE` *(Recommended on public URLs)* | Protects live paid APIs from unauthorized public visitors | Sent via `X-Court-Passcode` header; exchanges for signed HMAC session |

> **Talking Avatar Note**: `@talkingavatar/sdk` streams 24 kHz mono PCM16 directly from our role-scoped `Fish Live 3 + Claude` or `gpt-live-1.1` bridge (`avatar.pushAudio`), meaning the avatar provider **never** runs its own omniscient LLM brain and **never** receives secret case context. Toggle **Live Face Video** off anytime in the Speak tab for data-saving portrait + live voice mode, or use the Text Interrogation Fallback in silent environments.

---

## 3. Local & Cloud Run Launch Instructions

### Local / Cloud Sandbox Run
```bash
# 1. Install dependencies, typecheck, and build client + server
npm install
npm run typecheck
npm run build

# 2. Start production server (binds 0.0.0.0:8080 by default)
npm start
```

### Automated Test & Audit Commands
```bash
# Run M1 Security Isolation, Paired Record/Truth Identity, Provider Separation & 3-Consultation tests ($0.00)
npm run test:m1

# Run M8 Surgical Live Fish Live 3 + Claude Duplex & Fish transcribe-2-pro Verification (<$0.004)
npm run test:m8

# Run M6 Fresh End-to-End Umpire Compilation (Guided Case 1 + Standard Case 2 with full media)
npm run test:m6

# Run M7 Real Live Providers (gpt-live-1.1 + TalkingAvatar 832x468 + Live Anthropic Judge + Outage 503)
npm run test:m7
```

### Deploying to Google Cloud Run (HTTPS for Real Android Phone Play)
Because Android Chrome requires a secure `https://` origin for `navigator.mediaDevices.getUserMedia` microphone access:
```bash
gcloud run deploy the-record-stands \
  --source . \
  --region europe-west2 \
  --allow-unauthenticated \
  --port 8080 \
  --memory 1Gi \
  --cpu 2 \
  --timeout 900 \
  --min-instances 1 \
  --max-instances 3 \
  --session-affinity \
  --set-env-vars="NODE_ENV=production,ACCESS_PASSCODE=<choose-your-passcode>"
```
Once deployed over HTTPS, either store keys in the server's AES-256-GCM encrypted runtime vault (`server_vault/runtime_keys`) via **Audio & Vault**, or attach Secret Manager secrets as plain names (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `FISH_API_KEY`, `TALKINGAVATAR_API_KEY`) or game-prefixed names (`TRS_OPENAI_API_KEY`, `TRS_ANTHROPIC_API_KEY`, `TRS_FISH_API_KEY`, `TRS_TALKINGAVATAR_API_KEY`). At startup, the server logs any missing provider key by name only without printing secret values.

---

## 4. Android Mobile Phone Playtest Checklist (Under-the-Duvet Guide)

1. **Open HTTPS URL in Android Chrome** and enter your Chambers Passcode if configured.
2. **Tap `New Game — Dispatch Umpire Compiler`**: Verify the Umpire’s spoken greeting plays (*"Yep, I'm compiling your case for you now, Counsel..."*), lock or background your phone for a couple of minutes, and return to verify background compilation continuity and **Break Ribbon & Start Case**.
3. **Inspect the Vellum Dossier (`📁 Dossier`)**: Search exhibit IDs/dates, tap a generated photographic plate to zoom, use **Pin to Compare** on two documents (`Focus A` / `Focus B`), and tap **+ Pin Note** to save an argument-tagged observation to `✒ Notebook`.
4. **Live Voice Pre-Trial Interview (`🎙 Speak`)**: Select your client or an eligible disclosed witness, tap **Start Live Voice & Witness Session**, grant Android Chrome microphone permission, ask a natural question, pause mid-thought to inspect a Dossier file (verifying `gpt-live-1.1` low-eagerness patient turn-taking), and test **Show Witness** on an exhibit.
5. **Convene Trial & Cross-Examine (`⚖ Court` → `🎙 Speak`)**: Deliver a brief spoken Opening Address, call a Crown/Defence witness to the Witness Box, watch the inline `832×468` Talking Avatar respond live, formally **Tender Exhibit to Court**, and test **Raise Objection!** after Opposing Counsel questions a witness.
6. **Spoken Final Closing & Blind Anthropic Verdict**: Record your spoken Closing Argument into the phone microphone, test **Fix STT Mishearing** if needed, hear Opposing Counsel's independent reply, and tap **Submit Admitted Record to Blind Judge for Verdict**.
7. **Unseal the Truth Vault**: Read/listen to the locked judgment, then tap **Break Wax Seal & Reveal What Objectively Happened** to compare the blind verdict against the frozen canonical truth—and dispatch Case 2 with your **3 optional investigative consultations**.

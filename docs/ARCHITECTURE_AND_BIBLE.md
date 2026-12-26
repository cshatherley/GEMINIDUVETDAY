# THE RECORD STANDS — Master Architecture, Ruleset & Art Bible (M0)

> **Fictional Legal Drama Notice**: *The Record Stands: Advocacy Before the Assizes of New Albion* is an original work of interactive fiction built for the DF9 Labs Gemini Duvet Day R&D Challenge (26 December 2026). All jurisdictions, statutes, cases, courts, persons, institutions, and documents are entirely fictional and do not represent real legal proceedings or legal advice.

---

## 1. Creative Vision & Fictional Jurisdiction

- **Title**: **THE RECORD STANDS** (*Advocacy Before the Assizes of New Albion*)
- **Setting**: The **High Court of Assize — Metropolitan Circuit of New Albion**, sitting at Old St. Jude's Sessions House. Broadly inspired by the procedural cadence, understatement, and intellectual tension of a modern British Crown Court, transposed into an original fictional common-law jurisdiction so rules remain accessible, crisp, and self-contained.
- **Core Dramatic Loop**: Every New Game dispatches **The Umpire** (Chief Clerk & Case Compiler of the Assize) to construct an original hidden factual reality (`CanonicalTruthPrivate`), project strictly bounded memories to a cast of flawed human participants, assemble a realistic multi-document dossier containing genuine leads alongside plausible distractions, generate bespoke visual/audio exhibits, and cast live **GPT-Live-1.1** + **Talking Avatar** witnesses. Meanwhile, the **Presiding Judge** (powered exclusively by an isolated **Anthropic** model) knows **nothing** beyond the formally admitted Court Record.

---

## 2. The New Albion Assize Code (Fictional Legal Ruleset)

1. **Roles & Asymmetry**:
   - **Counsel for the Crown (Prosecution)**: Must prove every essential element of the indictment so the Judge is **"Sure Upon the Admitted Record"** (high criminal standard). Receives the Crown Disclosure Bundle, Investigator Interviews, and pre-trial access to Prosecution & neutral disclosed witnesses, **excluding** private pre-trial interviews with the Accused.
   - **Counsel for the Defence**: Succeeds if the Judge cannot be sure of guilt on the admitted record (or establishes a statutory affirmative defence on the balance of probabilities). Receives **exclusive Confidential Client Privilege pre-trial access** to interview the Accused, plus the Disclosed Bundle and willing Defence/neutral witnesses.
2. **The Closed Record Principle**:
   - Pre-trial dossier items, private notebook entries, Referee hints, and pre-trial interview transcripts are **not** before the Court automatically.
   - The Judge receives **only**:
     1. **Admitted Exhibits** (formally tendered by ID, authenticated/admitted under provenance rules, and not excluded).
     2. **Sworn In-Court Testimony** (excluding any question or answer ruled `STRUCK` upon sustained objection).
     3. **Procedural Stipulations** (agreed indictment charge & statutory elements).
     4. **Opening & Closing Speeches**, explicitly tagged `ADVOCACY_NOT_EVIDENCE` so unproven assertions in speeches cannot substitute for admitted proof.
3. **Admissibility & Objections**:
   - **Foundation/Provenance**: An exhibit must exist in the authorized dossier, be tendered during an eligible stage, and carry valid disclosure provenance or witness authentication.
   - **Questioning Rules**: Direct examination prohibits leading witnesses on disputed core facts; cross-examination permits leading questions but prohibits compound traps, misstating the admitted record, harassment, or asking a witness to speculate beyond personal observation.
   - **Sustained Objections**: When an objection is sustained by procedural ruling, the tainted utterance is marked `STRUCK` and physically omitted from `JudgeSessionInput`.
4. **Trial Stages**:
   - `COMPILING` → `BRIEFING` → `PREPARATION` → `TRIAL_OPENING` → `TRIAL_EXAMINATION` → `TRIAL_CLOSING` → `VERDICT_DELIBERATION` → `VERDICT_LOCKED` → `POST_TRIAL_REVEAL`.

---

## 3. Art Bible & Audio Direction

- **Visual Aesthetic**: *Lamp-Lit Chambers & Modern Heritage Assize* — inspired by British prestige legal television (*Silk*, *Criminal Justice*, *Anatomy of a Scandal*) with tactile paper hierarchy, restraint, and zero gamified clutter.
- **Palette (HSL Tailored — Zero Purple-on-Dark, Zero Neon Outlines)**:
  - `--bg-chambers`: `hsl(28, 18%, 8%)` (deep oiled walnut shadow)
  - `--bg-panel`: `hsl(26, 19%, 12%)` (panelled courtroom oak)
  - `--bg-elevated`: `hsl(27, 17%, 16%)` (slate leather desk blotter)
  - `--bg-vellum`: `hsl(38, 33%, 93%)` (archival cream paper for high-contrast dossier documents)
  - `--ink-vellum`: `hsl(24, 28%, 12%)` (iron-gall document ink)
  - `--text-primary`: `hsl(38, 26%, 92%)` (warm chalk ivory)
  - `--text-secondary`: `hsl(33, 14%, 68%)` (aged pewter)
  - `--accent-brass`: `hsl(39, 52%, 54%)` (burnished judicial brass)
  - `--accent-crimson`: `hsl(355, 58%, 44%)` (Crown ribbon oxblood)
  - `--accent-verdigris`: `hsl(160, 36%, 38%)` (admitted exhibit archival stamp)
- **Typography**:
  - Headings & Court Titles: `Newsreader` / `Cormorant Garamond` (tracked editorial serif).
  - Interface & Long-Form Reading: `Source Sans 3` (`>= 16px` mobile body text, `1.55` line height).
  - Docket IDs, Transcripts & Forensic Logs: `IBM Plex Mono`.
- **Generated Media Policy**:
  - Reusable atmospheric master scenes generated once and cached (`courtroom-bench.png`, `chambers-desk.png`, `interview-room.png`, `assize-crest.png`).
  - Per-case visual exhibits and witness fallback portraits generated fresh during Umpire compilation via `gpt-image-2.6-flare` from scoped factual prompts, saved under opaque content-addressed hashes (`asset_<12hex>.png`) with zero spoiler filenames or EXIF leaks.
- **Audio & Voice Architecture**:
  - **Live Cross-Examination & Interviews**: Pinned **`gpt-live-1.1`** with `speech_eagerness: "low"` and patient-listener prompting so thoughtful pauses while reading exhibits never cut the player off.
  - **Live Witness Face**: **`@talkingavatar/sdk`** (`LiveAvatar` server WebSocket -> `832×468` 25fps WebRTC `LiveAvatarView` on mobile), lip-syncing `gpt-live-1.1`'s 24 kHz PCM16 audio stream directly, with instant fallback to generated portrait + Web Audio output if video is disabled or credits end.
  - **Supplementary Voices & Recorded Exhibits**: **Fish Audio** (`FISH_API_KEY`) for the Umpire's spoken compilation briefing, recorded audio exhibits, opposing counsel speeches, and spoken delivery of the locked judicial judgment.
  - **Soundscape**: Gentle optional procedural room tone (timber hall hush / rain on leaded glass) with independent Voice, Ambience, and UI Cue sliders plus 1-tap **Quiet Mode**; auto-ducks completely whenever any character speaks.

---

## 4. Seven Security & Information Isolation Domains

```
┌──────────────────────────────────────────────────────────────────────┐
│ 1. TRUTH VAULT (Server-Only, SHA-256 Frozen)                         │
│    CanonicalTruthPrivate — accessed ONLY by UmpireCompiler (create)  │
│    and PostVerdictAnalyst (strictly AFTER VerdictLocked === true)    │
└───────────────┬──────────────────────────────────────────┬───────────┘
                │ Scoped one-way projection at compile     │ Post-lock only
                ▼                                          ▼
┌───────────────────────────────┐          ┌───────────────────────────┐
│ 2. PERSONA SCOPED STORE       │          │ 7. POST-VERDICT REVEAL    │
│    Client, Witnesses,         │          │    Compares VerdictLocked │
│    Opposing Counsel           │          │    vs CanonicalTruth      │
│    (OpenAI + GPT-Live-1.1)    │          └───────────────────────────┘
└───────────────┬───────────────┘
                │ Authoritative Referee state machine validates actions
                ▼
┌───────────────────────────────┐          ┌───────────────────────────┐
│ 3. PREPARATION & DOSSIER      │◄────────►│ 4. REFEREE & TUTOR DOMAIN │
│    Player role bundle, notes, │          │    Deterministic rules +  │
│    pre-trial interviews       │          │    OpenAI hints from      │
│    (No hidden truth labels)   │          │    player-visible files   │
└───────────────┬───────────────┘          └─────────────┬─────────────┘
                │ Formal Exhibit Admission &             │ Excludes STRUCK
                │ Sworn Non-Struck Testimony             │ & un-admitted items
                ▼                                        ▼
┌──────────────────────────────────────────────────────────────────────┐
│ 5. COURT RECORD PROJECTION (`CourtRecordProjection`)                 │
│    Admitted exhibits + sworn admissible testimony + tagged ADVOCACY  │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ Narrow typed projection (`JudgeSessionInput`)
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│ 6. BLIND JUDGE DOMAIN (Anthropic API ONLY — `claude-sonnet-5-6`)     │
│    Zero OpenAI fallback · Zero truth vault import · Zero tools       │
│    Validates citations against CourtRecord -> commits VerdictLocked  │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 5. Mobile-First & Deployment Architecture

- **Primary Target**: Android Chrome portrait (`360×800` to `430×932`), touch targets `>= 48px`, `100dvh` dynamic viewport handling for Android soft keyboard, `safe-area-inset-*` padding, inline `playsinline` video that never blocks the bottom Dossier/Notebook sheet.
- **Security & Cost Guardrails**:
  - Passcode / Bearer session gate + optional Firebase Auth Google Sign-In verification on all `/api/*` and `/ws/*` routes so unauthenticated visitors cannot invoke paid APIs.
  - Rate limits per IP/session, single active Umpire compilation per player, automatic idle shutdown on `gpt-live-1.1` and `LiveAvatar` sessions, and real-time `UsageLedger` tracking tokens, audio seconds, avatar seconds, and estimated USD against configurable caps.
- **Risk Register & Mitigations**:
  1. *TalkingAvatar `$1.00` credit pool (~50 min)* → Lazy-start only when player enters active live face call; auto-close on witness switch / 90s idle; seamless zero-drop switch to portrait + `gpt-live-1.1` audio on code `4002`.
  2. *Gemini API key returned 400* → Verified OpenAI (`gpt-image-2.6-flare`), Qwen (`qwen4-max`), Fish Audio, Anthropic (`claude-sonnet-5-6`), and TalkingAvatar are all `200 OK`; zero dependency on broken Gemini key at runtime.
  3. *Google Cloud Starter Tier auto-provisioning returned `CANNOT_CREATE_PROJECT`* → App built 100% Cloud-Run-ready (`PORT=8080`, `.gcloudignore`, `0.0.0.0` on `K_SERVICE`, dual Firestore/durable-disk persistence) with `google-cloud-onboarding` §4 standard billed project setup instructions ready for 1-command deploy upon user billing confirmation.

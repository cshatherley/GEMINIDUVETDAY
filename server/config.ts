/**
 * THE RECORD STANDS — Server Configuration & Pinned Provider Registry
 *
 * All model IDs verified live against authorized endpoints during M0.
 * Never logs, serializes, or returns raw API keys.
 */

import dotenv from 'dotenv';

dotenv.config();

export interface ProviderRuntimeOverrides {
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  FISH_API_KEY?: string;
  QWEN_API_KEY?: string;
  TALKINGAVATAR_API_KEY?: string;
  GEMINI_API_KEY?: string;
}

// In-memory runtime cache populated from server-only encrypted vault if configured on Cloud Run
const runtimeVaultKeys: ProviderRuntimeOverrides = {};

export function setRuntimeVaultKeys(overrides: ProviderRuntimeOverrides): void {
  for (const [k, v] of Object.entries(overrides)) {
    const keyName = k as keyof ProviderRuntimeOverrides;
    if (typeof v === 'string' && v.trim()) {
      runtimeVaultKeys[keyName] = v.trim();
    } else if (v === '') {
      delete runtimeVaultKeys[keyName];
    }
  }
}

function isLocalMockEndpointConfigured(name: string): boolean {
  const baseUrl =
    name === 'ANTHROPIC_API_KEY'
      ? process.env.ANTHROPIC_BASE_URL
      : name === 'OPENAI_API_KEY'
        ? process.env.OPENAI_BASE_URL
        : undefined;
  return Boolean(baseUrl && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(baseUrl));
}

export function getProviderKey(
  name:
    | 'OPENAI_API_KEY'
    | 'ANTHROPIC_API_KEY'
    | 'FISH_API_KEY'
    | 'QWEN_API_KEY'
    | 'TALKINGAVATAR_API_KEY'
    | 'GEMINI_API_KEY'
): string | undefined {
  const isCloudRun = Boolean(process.env.K_SERVICE);
  if (name === 'TALKINGAVATAR_API_KEY') {
    if (!isCloudRun && process.env.TRS_TALKINGAVATAR_API_KEY) {
      return process.env.TRS_TALKINGAVATAR_API_KEY;
    }
    return (
      runtimeVaultKeys.TALKINGAVATAR_API_KEY ||
      process.env.TRS_TALKINGAVATAR_API_KEY ||
      process.env.TALKINGAVATAR_API_KEY ||
      process.env.TALKING_AVATAR_API_KEY ||
      undefined
    );
  }
  // Outside Cloud Run (local / remote VM devbox), prefer live TRS_<NAME> session secret over any older local vault file,
  // EXCEPT when a unit test points ANTHROPIC_BASE_URL / OPENAI_BASE_URL to a 127.0.0.1 mock server (never send virtual tokens to localhost!)
  if (isLocalMockEndpointConfigured(name) && process.env[name]) {
    return process.env[name];
  }
  if (!isCloudRun && process.env[`TRS_${name}`]) {
    return process.env[`TRS_${name}`];
  }
  return runtimeVaultKeys[name] || process.env[`TRS_${name}`] || process.env[name] || undefined;
}

/**
 * Resolves this game's dedicated API key:
 * 1. Local 127.0.0.1/localhost mock server override in unit tests (`process.env[name]`).
 * 2. Local/devbox `TRS_<NAME>` override when outside Cloud Run.
 * 3. AES-256-GCM encrypted `server_vault` (`runtime_keys`).
 * 4. `TRS_<NAME>` environment variable.
 * 5. Plain `<NAME>` environment variable mounted on this game's dedicated service (matching README.md).
 */
export function getDedicatedGameProviderKey(
  name: 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY' | 'FISH_API_KEY'
): string | undefined {
  const isCloudRun = Boolean(process.env.K_SERVICE);
  if (isLocalMockEndpointConfigured(name) && process.env[name]) {
    return process.env[name];
  }
  if (!isCloudRun && process.env[`TRS_${name}`]) {
    return process.env[`TRS_${name}`];
  }
  if (runtimeVaultKeys[name]) {
    return runtimeVaultKeys[name];
  }
  if (process.env[`TRS_${name}`]) {
    return process.env[`TRS_${name}`];
  }
  if (process.env[name]) {
    return process.env[name];
  }
  return undefined;
}

/**
 * B2: Inspects configured vs missing provider keys BY NAME ONLY (never reads or prints secret values)
 * so startup logs clearly identify any missing key without risking credential leakage.
 */
export function inspectStartupProviderKeyStatus(): {
  configuredKeys: Array<'ANTHROPIC_API_KEY' | 'OPENAI_API_KEY' | 'FISH_API_KEY'>;
  missingKeys: Array<'ANTHROPIC_API_KEY' | 'OPENAI_API_KEY' | 'FISH_API_KEY'>;
  summaryMessage: string;
} {
  const requiredNames = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'FISH_API_KEY'] as const;
  const configuredKeys: Array<(typeof requiredNames)[number]> = [];
  const missingKeys: Array<(typeof requiredNames)[number]> = [];

  for (const keyName of requiredNames) {
    const resolved =
      keyName === 'FISH_API_KEY'
        ? getProviderKey('FISH_API_KEY')
        : getDedicatedGameProviderKey(keyName);
    if (resolved && resolved.trim().length > 0) {
      configuredKeys.push(keyName);
    } else {
      missingKeys.push(keyName);
    }
  }

  const summaryMessage =
    missingKeys.length === 0
      ? `[StartupKeys] All core provider keys configured (${configuredKeys.join(', ')}).`
      : `[StartupKeys] Missing provider key(s): ${missingKeys.join(', ')} (configured: ${configuredKeys.join(', ') || 'NONE'}). Configure missing keys via Encrypted Vault or environment variables.`;

  return { configuredKeys, missingKeys, summaryMessage };
}

import type {
  CharacterPublicProfile,
  ThinkingProvider,
  VoiceReasoningEngine,
} from '../src/shared/types.js';

// B1: Default thinking provider MUST be CLAUDE unless explicitly set to GPT by admin or DEFAULT_THINKING_PROVIDER=GPT
let runtimeAdminThinkingProvider: ThinkingProvider =
  process.env.DEFAULT_THINKING_PROVIDER === 'GPT' ? 'GPT' : 'CLAUDE';

// Default $12.00/day cap (~8–12 complete trials/day while guarding against runaway API spend)
let runtimeDailySpendLimitUsd = Number(process.env.DAILY_SPEND_LIMIT_USD || 12.0);

export function getAdminThinkingProvider(): ThinkingProvider {
  return runtimeAdminThinkingProvider;
}

export function setAdminThinkingProvider(provider: ThinkingProvider): void {
  runtimeAdminThinkingProvider = provider === 'GPT' ? 'GPT' : 'CLAUDE';
}

export function getDailySpendLimitUsd(): number {
  return runtimeDailySpendLimitUsd;
}

export function setDailySpendLimitUsd(limitUsd: number): void {
  if (Number.isFinite(limitUsd) && limitUsd >= 0.1) {
    runtimeDailySpendLimitUsd = Number(limitUsd.toFixed(2));
  }
}

/**
 * Hard Per-Case Provider Lock:
 * - Every case and Umpire compilation job stays permanently on the `thinkingProvider` it started with.
 * - Pre-existing cases created before `thinkingProvider` existed (including finished R v. Marchbank)
 *   default deterministically to `'CLAUDE'` so historical records never switch provider.
 */
export function resolveCaseThinkingProvider(
  record?: { thinkingProvider?: ThinkingProvider | null } | null
): ThinkingProvider {
  if (record?.thinkingProvider === 'GPT') return 'GPT';
  if (record?.thinkingProvider === 'CLAUDE') return 'CLAUDE';
  return 'CLAUDE';
}

export const SERVER_CONFIG = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  isCloudRun: Boolean(process.env.K_SERVICE),
  dataDir: process.env.DATA_DIR || './data',
  generatedAssetsDir: process.env.GENERATED_ASSETS_DIR || './data/generated-assets',

  // Optional personal passcode gate (protects paid API credits when set)
  accessPasscode: process.env.ACCESS_PASSCODE || '',

  // Pinned Verified Models (Admin-selectable Claude or GPT thinking brain + unchanged Fish Audio voice layer)
  models: {
    // OpenAI Live Voice (Legacy direct voice alternative)
    liveVoiceModel: 'gpt-live-1.1' as const,
    liveSpeechEagerness: 'low' as const,

    // Fish Audio Live 3 Full-Duplex Voice & Transcription (`$1.00/hr` Duplex, `$0.06/hr` STT) — unchanged across both Claude & GPT!
    fishLiveModel: 'live-3' as const,
    fishTranscribeModel: 'transcribe-2-pro' as const,
    fishTtsModel: 's3-pro' as const,

    // Claude Thinking Models (`CLAUDE` mode)
    claudeCharacterFastModel: process.env.CLAUDE_CHARACTER_MODEL || 'claude-haiku-5-5',
    claudeUmpireArchitectModel: process.env.CLAUDE_ARCHITECT_MODEL || 'claude-sonnet-5-6',
    judgeAnthropicModel: process.env.JUDGE_ANTHROPIC_MODEL || 'claude-sonnet-5-6',

    // Official December 2026 GPT-6 Thinking Models (`GPT` mode — https://developers.openai.com/api/docs/models)
    // - Strong (`gpt-6.2-sol`): $2/$10 per MTok ($0.10/MTok cached read at 0.05x) — Blind Judge, Referee/Mentor, Case Creation, Opposing Speeches
    // - Fast (`gpt-6.1-terra`): $1/$5 per MTok ($0.05/MTok cached read at 0.05x, reasoning: 'none') — Live Witnesses & fast examination turns
    gptStrongModel: process.env.GPT_STRONG_MODEL || 'gpt-6.2-sol',
    gptFastWitnessModel: process.env.GPT_FAST_WITNESS_MODEL || 'gpt-6.1-terra',
    judgeGptModel: process.env.JUDGE_GPT_MODEL || 'gpt-6.2-sol',

    // Legacy alias bindings mapped to official GPT-6 models
    umpireArchitectModel: process.env.UMPIRE_MODEL || 'gpt-6.2-sol',
    umpireFastModel: process.env.UMPIRE_FAST_MODEL || 'gpt-6.1-terra',
    refereeModel: process.env.REFEREE_MODEL || 'gpt-6.2-sol',
    opposingCounselModel: process.env.OPPOSING_COUNSEL_MODEL || 'gpt-6.2-sol',

    // OpenAI Case-Specific Exhibit & Portrait Image Generation
    imageModel: process.env.IMAGE_MODEL || 'gpt-image-2.6-flare',

    // OpenAI Verbatim Audio Transcription Fallback
    transcribeModel: 'gpt-4o-transcribe' as const,

    // Qwen Auxiliary Critic (Optional independent validation critic)
    qwenBaseUrl:
      process.env.QWEN_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    qwenCriticModel: process.env.QWEN_MODEL || 'qwen4-max',
  },

  // Cost & Rate Guardrails
  limits: {
    defaultDailySpendLimitUsd: Number(process.env.DAILY_SPEND_LIMIT_USD || 12.0),
    maxCompilationSpendUsd: Number(process.env.MAX_COMPILATION_SPEND_USD || 2.5),
    maxVoiceMinutesPerSession: Number(process.env.MAX_VOICE_MINUTES_PER_SESSION || 45),
    maxAvatarMinutesPerSession: Number(process.env.MAX_AVATAR_MINUTES_PER_SESSION || 15),
    avatarIdleTimeoutMs: 180_000,
    voiceIdleTimeoutMs: 420_000,
    apiRequestsPerMinutePerSession: 120,
    maxUmpireRetriesPerStage: 2,
  },
};

export interface FishLive3VoicePreset {
  name: string;
  referenceId: string;
  presentation: 'FEMININE' | 'MASCULINE';
  characterTone: string;
}

/**
 * Official Verified Fish Audio Live 3 Conversational Voice Presets
 * (`https://docs.fish.audio/features/choose-voice-agent`)
 */
export const FISH_LIVE3_VOICES: readonly FishLive3VoicePreset[] = [
  // Feminine (6 distinct courtroom personas)
  {
    name: 'Clara',
    referenceId: '1c8ce946e6c847e6a3b32a88cce2a1e4',
    presentation: 'FEMININE',
    characterTone: 'Warm, composed professional',
  },
  {
    name: 'Nora',
    referenceId: 'ea43bb2019214265a675f69fe4bcc14e',
    presentation: 'FEMININE',
    characterTone: 'Poised, articulate witness',
  },
  {
    name: 'Harper',
    referenceId: '95df3b76803249da8b36795a55e9a535',
    presentation: 'FEMININE',
    characterTone: 'Crisp, observant specialist',
  },
  {
    name: 'Patricia',
    referenceId: 'c4e84d4cd97b4153bcd78560460f1c61',
    presentation: 'FEMININE',
    characterTone: 'Authoritative senior figure',
  },
  {
    name: 'Maddie',
    referenceId: '90f9c20fa030430c85ddf3b6608ed1ad',
    presentation: 'FEMININE',
    characterTone: 'Direct, candid observer',
  },
  {
    name: 'Brianna',
    referenceId: 'd50f7dccfb994c238f639be665dc325b',
    presentation: 'FEMININE',
    characterTone: 'Expressive, guarded participant',
  },
  // Masculine (6 distinct courtroom personas)
  {
    name: 'Owen',
    referenceId: 'a47bfeff3bc1493cb92a04c8fe4eb762',
    presentation: 'MASCULINE',
    characterTone: 'Measured, grounded witness',
  },
  {
    name: 'Marco',
    referenceId: 'b905eff67d954eb7bbe0754e6e62b3ea',
    presentation: 'MASCULINE',
    characterTone: 'Firm, decisive professional',
  },
  {
    name: 'Milo',
    referenceId: 'f022291776c7474eb71403c454142ba6',
    presentation: 'MASCULINE',
    characterTone: 'Quick, defensive observer',
  },
  {
    name: 'Jonah',
    referenceId: 'c2bc3b0c9c7943f3a49e5b7cdb730792',
    presentation: 'MASCULINE',
    characterTone: 'Deep, grave senior officer',
  },
  {
    name: 'Ethan',
    referenceId: '283c705d24334216964ff9ec67c6b987',
    presentation: 'MASCULINE',
    characterTone: 'Careful, earnest clerk or analyst',
  },
  {
    name: 'Tyler',
    referenceId: '6b352181d9064977b3ec46de5cf01b39',
    presentation: 'MASCULINE',
    characterTone: 'Blunt, pragmatic specialist',
  },
];

const FEMININE_AVATAR_IDS = new Set([
  'ava1',
  'ava3',
  'ava5',
  'ava7',
  'ava9',
  'ava11',
  'ava14',
  'ava16',
  'ava18',
  'ava20',
  'ava24',
]);

const FEMININE_OPENAI_VOICES = new Set([
  'marin',
  'coral',
  'sage',
  'shimmer',
  'willow',
  'gleam',
  'vesper',
  'alloy',
  'shida',
  'delta',
]);

function inferCharacterPresentation(profile: CharacterPublicProfile): 'FEMININE' | 'MASCULINE' {
  if (FEMININE_AVATAR_IDS.has(profile.avatarConfig.avatarId)) return 'FEMININE';
  if (FEMININE_OPENAI_VOICES.has(profile.avatarConfig.voiceId)) return 'FEMININE';
  return 'MASCULINE';
}

/**
 * Deterministically assigns each cast member a distinct, gender-matched Fish Live 3 voice
 * without collisions across a case's cast (and works on already-compiled archived cases).
 */
export function resolveFishLive3VoiceForCharacter(
  profile: CharacterPublicProfile,
  cast: CharacterPublicProfile[],
  caseSalt = ''
): FishLive3VoicePreset {
  if (profile.avatarConfig.fishVoiceReferenceId) {
    const exact = FISH_LIVE3_VOICES.find(
      (v) => v.referenceId === profile.avatarConfig.fishVoiceReferenceId
    );
    if (exact) return exact;
  }

  const pres = inferCharacterPresentation(profile);
  const pool = FISH_LIVE3_VOICES.filter((v) => v.presentation === pres);
  const samePresCast = cast.filter((c) => inferCharacterPresentation(c) === pres);
  const slotIdx = Math.max(
    0,
    samePresCast.findIndex((c) => c.characterId === profile.characterId)
  );

  // Deterministic per-case rotation so Case 1..40 rotate starting voice across the 6 presets
  let hash = 0;
  const seedStr = `${caseSalt}:${samePresCast[0]?.fullName || profile.fullName}`;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  return pool[(hash + slotIdx) % pool.length]!;
}

/**
 * Resolves the active Voice Transport Layer:
 * - Defaults to `'FISH_CLAUDE'` (the Fish Live 3 Full-Duplex transport, pairing Fish voices with
 *   whichever thinking provider — Claude or GPT — the case is locked to!) whenever `FISH_API_KEY`
 *   and at least one thinking provider key are configured.
 * - Honours explicit `'OPENAI_LIVE'` only when specifically requested by developer debug override.
 */
export function resolveVoiceReasoningEngine(
  requested?: string | null
): VoiceReasoningEngine {
  const hasFishDuplex =
    Boolean(getProviderKey('FISH_API_KEY')) &&
    (Boolean(getDedicatedGameProviderKey('ANTHROPIC_API_KEY')) ||
      Boolean(getDedicatedGameProviderKey('OPENAI_API_KEY')));
  const hasOpenAi = Boolean(getProviderKey('OPENAI_API_KEY'));

  if (requested === 'OPENAI_LIVE' && hasOpenAi) {
    return 'OPENAI_LIVE';
  }
  if (hasFishDuplex) {
    return 'FISH_CLAUDE';
  }
  return 'OPENAI_LIVE';
}

export function getProviderAvailabilitySummary(): Record<
  string,
  { configured: boolean; pinnedModel?: string; notes?: string }
> {
  return {
    fishLive3Claude: {
      configured:
        Boolean(getProviderKey('FISH_API_KEY')) &&
        (Boolean(getDedicatedGameProviderKey('ANTHROPIC_API_KEY')) ||
          Boolean(getDedicatedGameProviderKey('OPENAI_API_KEY'))),
      notes: 'Fish Live 3 Full-Duplex courtroom voice transport',
    },
    openai: {
      configured: Boolean(getDedicatedGameProviderKey('OPENAI_API_KEY')),
      notes: 'Dedicated per-game OpenAI thinking & exhibit generation credentials',
    },
    anthropicJudge: {
      configured: Boolean(getDedicatedGameProviderKey('ANTHROPIC_API_KEY')),
      notes: 'Dedicated per-game Anthropic thinking & judicial credentials',
    },
    talkingAvatar: {
      configured: Boolean(getProviderKey('TALKINGAVATAR_API_KEY')),
    },
    fishAudio: {
      configured: Boolean(getProviderKey('FISH_API_KEY')),
    },
    qwenCritic: {
      configured: Boolean(getProviderKey('QWEN_API_KEY')),
    },
  };
}

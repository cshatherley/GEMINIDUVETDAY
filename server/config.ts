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

export function getProviderKey(
  name:
    | 'OPENAI_API_KEY'
    | 'ANTHROPIC_API_KEY'
    | 'FISH_API_KEY'
    | 'QWEN_API_KEY'
    | 'TALKINGAVATAR_API_KEY'
    | 'GEMINI_API_KEY'
): string | undefined {
  if (name === 'TALKINGAVATAR_API_KEY') {
    return (
      runtimeVaultKeys.TALKINGAVATAR_API_KEY ||
      process.env.TRS_TALKINGAVATAR_API_KEY ||
      process.env.TALKINGAVATAR_API_KEY ||
      process.env.TALKING_AVATAR_API_KEY ||
      undefined
    );
  }
  return runtimeVaultKeys[name] || process.env[`TRS_${name}`] || process.env[name] || undefined;
}

import type { CharacterPublicProfile, VoiceReasoningEngine } from '../src/shared/types.js';

export const SERVER_CONFIG = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  isCloudRun: Boolean(process.env.K_SERVICE),
  dataDir: process.env.DATA_DIR || './data',
  generatedAssetsDir: process.env.GENERATED_ASSETS_DIR || './data/generated-assets',

  // Optional personal passcode gate (protects paid API credits when set)
  accessPasscode: process.env.ACCESS_PASSCODE || '',

  // Pinned Verified Models (Mandatory Provider Separation: Judge = Anthropic ONLY)
  models: {
    // OpenAI Live Voice (Section 8: Pinned strictly to gpt-live-1.1, low eagerness)
    liveVoiceModel: 'gpt-live-1.1' as const,
    liveSpeechEagerness: 'low' as const,

    // Fish Audio Live 3 Full-Duplex Voice & Transcription (`$1.00/hr` Duplex, `$0.06/hr` STT)
    fishLiveModel: 'live-3' as const,
    fishTranscribeModel: 'transcribe-2-pro' as const,
    fishTtsModel: 's3-pro' as const,

    // Claude Non-Judge Character, Referee, Opposing Counsel & Umpire Models
    // (Strictly isolated from Blind Judge session — zero shared history, state, or Truth Vault access)
    claudeCharacterFastModel: process.env.CLAUDE_CHARACTER_MODEL || 'claude-haiku-5-5',
    claudeUmpireArchitectModel: process.env.CLAUDE_ARCHITECT_MODEL || 'claude-sonnet-5-6',

    // OpenAI Umpire Case Construction & Validation (Selectable alternative)
    umpireArchitectModel: process.env.UMPIRE_MODEL || 'gpt-5.4',
    umpireFastModel: process.env.UMPIRE_FAST_MODEL || 'gpt-5.4-mini',

    // OpenAI Referee & Independent Opposing Counsel (Selectable alternative)
    refereeModel: process.env.REFEREE_MODEL || 'gpt-5.4-mini',
    opposingCounselModel: process.env.OPPOSING_COUNSEL_MODEL || 'gpt-5.4',

    // OpenAI Case-Specific Exhibit & Portrait Image Generation
    imageModel: process.env.IMAGE_MODEL || 'gpt-image-2.6-flare',

    // OpenAI Verbatim Audio Transcription Fallback
    transcribeModel: 'gpt-4o-transcribe' as const,

    // Anthropic Blind Judge (Section 4.A: MANDATORY PROVIDER SEPARATION — NEVER OpenAI!)
    judgeAnthropicModel: process.env.JUDGE_ANTHROPIC_MODEL || 'claude-sonnet-5-6',

    // Qwen Auxiliary Critic (Optional independent validation critic)
    qwenBaseUrl:
      process.env.QWEN_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    qwenCriticModel: process.env.QWEN_MODEL || 'qwen4-max',
  },

  // Cost & Rate Guardrails
  limits: {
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
 * Resolves the active Voice & Reasoning Engine:
 * - Defaults to `'FISH_CLAUDE'` when both `FISH_API_KEY` and `ANTHROPIC_API_KEY` are configured
 *   (conserving OpenAI balance while delivering 186ms Fish Live 3 full-duplex + Claude reasoning).
 * - Honours explicit `'OPENAI_LIVE'` or `'FISH_CLAUDE'` selection whenever credentials exist.
 */
export function resolveVoiceReasoningEngine(
  requested?: string | null
): VoiceReasoningEngine {
  const hasFishClaude =
    Boolean(getProviderKey('FISH_API_KEY')) && Boolean(getProviderKey('ANTHROPIC_API_KEY'));
  const hasOpenAi = Boolean(getProviderKey('OPENAI_API_KEY'));

  if (requested === 'OPENAI_LIVE' && hasOpenAi) {
    return 'OPENAI_LIVE';
  }
  if (requested === 'FISH_CLAUDE' && hasFishClaude) {
    return 'FISH_CLAUDE';
  }
  if (hasFishClaude) {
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
        Boolean(getProviderKey('FISH_API_KEY')) && Boolean(getProviderKey('ANTHROPIC_API_KEY')),
      pinnedModel: `Fish ${SERVER_CONFIG.models.fishLiveModel} + ${SERVER_CONFIG.models.claudeCharacterFastModel}`,
      notes: `Selectable engine (Default: ${resolveVoiceReasoningEngine()}) · Full-duplex $1/hr + Claude reasoning`,
    },
    openai: {
      configured: Boolean(getProviderKey('OPENAI_API_KEY')),
      pinnedModel: `${SERVER_CONFIG.models.liveVoiceModel} / ${SERVER_CONFIG.models.umpireArchitectModel} / ${SERVER_CONFIG.models.imageModel}`,
      notes: 'Selectable engine alternative (GPT-Live-1.1 low eagerness + exhibits)',
    },
    anthropicJudge: {
      configured: Boolean(getProviderKey('ANTHROPIC_API_KEY')),
      pinnedModel: SERVER_CONFIG.models.judgeAnthropicModel,
      notes: 'Strictly isolated Blind Judge provider; zero cross-provider fallback',
    },
    talkingAvatar: {
      configured: Boolean(getProviderKey('TALKINGAVATAR_API_KEY')),
      pinnedModel: 'LiveAvatar 832x468 @ 25fps WebRTC',
    },
    fishAudio: {
      configured: Boolean(getProviderKey('FISH_API_KEY')),
      pinnedModel: `Fish Live 3 / ${SERVER_CONFIG.models.fishTranscribeModel} / ${SERVER_CONFIG.models.fishTtsModel}`,
    },
    qwenCritic: {
      configured: Boolean(getProviderKey('QWEN_API_KEY')),
      pinnedModel: SERVER_CONFIG.models.qwenCriticModel,
    },
  };
}

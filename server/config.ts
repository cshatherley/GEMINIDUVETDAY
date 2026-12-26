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
    if (typeof v === 'string' && v.trim()) {
      runtimeVaultKeys[k as keyof ProviderRuntimeOverrides] = v.trim();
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
      process.env.TALKINGAVATAR_API_KEY ||
      process.env.TALKING_AVATAR_API_KEY ||
      undefined
    );
  }
  return runtimeVaultKeys[name] || process.env[name] || undefined;
}

export const SERVER_CONFIG = {
  port: Number(process.env.PORT || 8080),
  host: process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1',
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

    // OpenAI Umpire Case Construction & Validation
    umpireArchitectModel: process.env.UMPIRE_MODEL || 'gpt-5.4',
    umpireFastModel: process.env.UMPIRE_FAST_MODEL || 'gpt-5.4-mini',

    // OpenAI Referee & Independent Opposing Counsel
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
    maxVoiceMinutesPerSession: Number(process.env.MAX_VOICE_MINUTES_PER_SESSION || 20),
    maxAvatarMinutesPerSession: Number(process.env.MAX_AVATAR_MINUTES_PER_SESSION || 8),
    avatarIdleTimeoutMs: 90_000,
    voiceIdleTimeoutMs: 180_000,
    apiRequestsPerMinutePerSession: 90,
    maxUmpireRetriesPerStage: 2,
  },
};

export function getProviderAvailabilitySummary(): Record<
  string,
  { configured: boolean; pinnedModel?: string; notes?: string }
> {
  return {
    openai: {
      configured: Boolean(getProviderKey('OPENAI_API_KEY')),
      pinnedModel: `${SERVER_CONFIG.models.liveVoiceModel} / ${SERVER_CONFIG.models.umpireArchitectModel} / ${SERVER_CONFIG.models.imageModel}`,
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
      pinnedModel: 'Fish Audio Neural TTS',
    },
    qwenCritic: {
      configured: Boolean(getProviderKey('QWEN_API_KEY')),
      pinnedModel: SERVER_CONFIG.models.qwenCriticModel,
    },
  };
}

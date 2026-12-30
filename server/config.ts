/**
 * THE RECORD STANDS — Server Configuration & Pinned Provider Registry
 *
 * All model IDs verified live against authorized endpoints during M0.
 * Never logs, serializes, or returns raw API keys.
 */

import dotenv from 'dotenv';

import { getStockPortraitByUrl } from './domains/umpire/stock-portraits.js';

dotenv.config();

export interface ProviderRuntimeOverrides {
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  FISH_API_KEY?: string;
  QWEN_API_KEY?: string;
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
    | 'GEMINI_API_KEY'
): string | undefined {
  const isCloudRun = Boolean(process.env.K_SERVICE);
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
  regionAccent: string;
  ageBand: 'YOUNG_ADULT' | 'ADULT' | 'MATURE' | 'SENIOR';
  registerClass: 'BENCH_AND_SILK' | 'PROFESSIONAL_SPECIALIST' | 'EVERYDAY_REGIONAL';
  characterTone: string;
}

/**
 * Legacy US starter preset IDs kept strictly for read-only backward lookup on historical
 * archived cases (e.g. finished R v. Marchbank) that stored an explicit `fishVoiceReferenceId`.
 * Never selected for new cases.
 */
export const LEGACY_US_FISH_LIVE3_VOICES: readonly FishLive3VoicePreset[] = [
  {
    name: 'Clara',
    referenceId: '1c8ce946e6c847e6a3b32a88cce2a1e4',
    presentation: 'FEMININE',
    regionAccent: 'Legacy Archive',
    ageBand: 'ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Archived preset',
  },
  {
    name: 'Nora',
    referenceId: 'ea43bb2019214265a675f69fe4bcc14e',
    presentation: 'FEMININE',
    regionAccent: 'Legacy Archive',
    ageBand: 'ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Archived preset',
  },
  {
    name: 'Harper',
    referenceId: '95df3b76803249da8b36795a55e9a535',
    presentation: 'FEMININE',
    regionAccent: 'Legacy Archive',
    ageBand: 'ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Archived preset',
  },
  {
    name: 'Patricia',
    referenceId: 'c4e84d4cd97b4153bcd78560460f1c61',
    presentation: 'FEMININE',
    regionAccent: 'Legacy Archive',
    ageBand: 'MATURE',
    registerClass: 'BENCH_AND_SILK',
    characterTone: 'Archived preset',
  },
  {
    name: 'Maddie',
    referenceId: '90f9c20fa030430c85ddf3b6608ed1ad',
    presentation: 'FEMININE',
    regionAccent: 'Legacy Archive',
    ageBand: 'YOUNG_ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Archived preset',
  },
  {
    name: 'Brianna',
    referenceId: 'd50f7dccfb994c238f639be665dc325b',
    presentation: 'FEMININE',
    regionAccent: 'Legacy Archive',
    ageBand: 'ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Archived preset',
  },
  {
    name: 'Owen',
    referenceId: 'a47bfeff3bc1493cb92a04c8fe4eb762',
    presentation: 'MASCULINE',
    regionAccent: 'Legacy Archive',
    ageBand: 'MATURE',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Archived preset',
  },
  {
    name: 'Marco',
    referenceId: 'b905eff67d954eb7bbe0754e6e62b3ea',
    presentation: 'MASCULINE',
    regionAccent: 'Legacy Archive',
    ageBand: 'ADULT',
    registerClass: 'BENCH_AND_SILK',
    characterTone: 'Archived preset',
  },
  {
    name: 'Milo',
    referenceId: 'f022291776c7474eb71403c454142ba6',
    presentation: 'MASCULINE',
    regionAccent: 'Legacy Archive',
    ageBand: 'YOUNG_ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Archived preset',
  },
  {
    name: 'Jonah',
    referenceId: 'c2bc3b0c9c7943f3a49e5b7cdb730792',
    presentation: 'MASCULINE',
    regionAccent: 'Legacy Archive',
    ageBand: 'SENIOR',
    registerClass: 'BENCH_AND_SILK',
    characterTone: 'Archived preset',
  },
  {
    name: 'Ethan',
    referenceId: '283c705d24334216964ff9ec67c6b987',
    presentation: 'MASCULINE',
    regionAccent: 'Legacy Archive',
    ageBand: 'ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Archived preset',
  },
  {
    name: 'Tyler',
    referenceId: '6b352181d9064977b3ec46de5cf01b39',
    presentation: 'MASCULINE',
    regionAccent: 'Legacy Archive',
    ageBand: 'ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Archived preset',
  },
];

/**
 * Section A (#1 & #2): Verified British Isles & Regional Voice Roster (22 voices, state=trained)
 * Compatible across BOTH Fish `live-3` Duplex (`session.start.voice.reference_id`) and Fish `s3-pro` TTS.
 * Spans Southern British/Bench, London Estuary, Manchester/Northern, Light Yorkshire, English Midlands,
 * Glasgow/Aberdeen/Dundee/Oban Scottish, Galway/Limerick Irish, and South Asian English — mixed regions
 * and classes, never all posh, with one fixed voice locked per character everywhere.
 */
export const FISH_LIVE3_VOICES: readonly FishLive3VoicePreset[] = [
  // Feminine (11 distinct British & regional personas)
  {
    name: 'Margaret',
    referenceId: '22220edad3e748d386b68377ae0fe0f2',
    presentation: 'FEMININE',
    regionAccent: 'London / Assize Bench',
    ageBand: 'MATURE',
    registerClass: 'BENCH_AND_SILK',
    characterTone: 'Commanding, composed senior London figure',
  },
  {
    name: 'Miriam',
    referenceId: 'c388da10f9444091949cd74eda1fe236',
    presentation: 'FEMININE',
    regionAccent: 'Cultured London',
    ageBand: 'SENIOR',
    registerClass: 'BENCH_AND_SILK',
    characterTone: 'Rich low register, crisp, dry and deliberate',
  },
  {
    name: 'Sophia',
    referenceId: '0efe38923c0b445ab09382e851ae1e30',
    presentation: 'FEMININE',
    regionAccent: 'Southern British',
    ageBand: 'ADULT',
    registerClass: 'BENCH_AND_SILK',
    characterTone: 'Poised, formal courtroom counsel or executive',
  },
  {
    name: 'Imogen',
    referenceId: '97658b3f0c3b48c99384bcd50851db3d',
    presentation: 'FEMININE',
    regionAccent: 'Standard British',
    ageBand: 'ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Clear, analytical forensic or medical specialist',
  },
  {
    name: 'Freya',
    referenceId: '8abfa9ebd4c24a3399b68c3cdac8c7b5',
    presentation: 'FEMININE',
    regionAccent: 'Modern British',
    ageBand: 'YOUNG_ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Brisk, assured junior professional or officer',
  },
  {
    name: 'Megan',
    referenceId: '705690224f264386b87fb598083ab022',
    presentation: 'FEMININE',
    regionAccent: 'London Estuary',
    ageBand: 'YOUNG_ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Warm, candid everyday London Estuary speaker',
  },
  {
    name: 'Mairi',
    referenceId: '3897a3e651e84c53b4f6be15edcc89e2',
    presentation: 'FEMININE',
    regionAccent: 'Glasgow Scottish',
    ageBand: 'YOUNG_ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Grounded, natural West of Scotland speaker',
  },
  {
    name: 'Rhona',
    referenceId: '3ddbbc599bc14f25b8e7430679737357',
    presentation: 'FEMININE',
    regionAccent: 'Aberdeen Scottish',
    ageBand: 'ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Calm, steady North-East coastal Scottish speaker',
  },
  {
    name: 'Edith',
    referenceId: '70b6b1b0158e4a15a477bb05484583a8',
    presentation: 'FEMININE',
    regionAccent: 'Light Yorkshire',
    ageBand: 'SENIOR',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Unhurried, observant older Yorkshire witness',
  },
  {
    name: 'Eimear',
    referenceId: 'b47bb94bf3ce42b2a7643c31af62c553',
    presentation: 'FEMININE',
    regionAccent: 'Galway Irish',
    ageBand: 'ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Clear, empathetic Galway Irish speaker',
  },
  {
    name: 'Priya',
    referenceId: '18b1276891524bd786fb8a59ecd3630a',
    presentation: 'FEMININE',
    regionAccent: 'South Asian English',
    ageBand: 'ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Crisp, articulate clinician or technical specialist',
  },

  // Masculine (11 distinct British & regional personas)
  {
    name: 'Richard',
    referenceId: 'fbc1029c018041d4b17f2c1e57222dff',
    presentation: 'MASCULINE',
    regionAccent: 'Southern British / Assize Bench',
    ageBand: 'SENIOR',
    registerClass: 'BENCH_AND_SILK',
    characterTone: 'Measured, authoritative Assize Judge baritone',
  },
  {
    name: 'Rupert',
    referenceId: 'f83f2e43d24b4bccb3bd3a63a950aa93',
    presentation: 'MASCULINE',
    regionAccent: 'Southern British',
    ageBand: 'MATURE',
    registerClass: 'BENCH_AND_SILK',
    characterTone: 'Composed, formal King’s Counsel or senior official',
  },
  {
    name: 'Alistair',
    referenceId: '9a3a69c63dbc4774ac41b03945229dc8',
    presentation: 'MASCULINE',
    regionAccent: 'Standard British',
    ageBand: 'ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Warm, clear Clerk of Assize or senior inspector',
  },
  {
    name: 'Callum',
    referenceId: '264f4b16b61a4d63b00c5959ed55dbb9',
    presentation: 'MASCULINE',
    regionAccent: 'Standard British',
    ageBand: 'ADULT',
    registerClass: 'PROFESSIONAL_SPECIALIST',
    characterTone: 'Level, methodical forensic pathologist or engineer',
  },
  {
    name: 'James',
    referenceId: '08b4100b4c3747fe84ed8b57d26a95ba',
    presentation: 'MASCULINE',
    regionAccent: 'Manchester / Northern',
    ageBand: 'YOUNG_ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Direct, level-headed Mancunian witness or constable',
  },
  {
    name: 'Rhys',
    referenceId: '43d0c55ea6814a9dab44a06ddfe03658',
    presentation: 'MASCULINE',
    regionAccent: 'Modern Everyday British',
    ageBand: 'YOUNG_ADULT',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Relaxed, unpretentious everyday British witness',
  },
  {
    name: 'Gordon',
    referenceId: '8fc159b6d6e7417d85d49033be1e81a4',
    presentation: 'MASCULINE',
    regionAccent: 'Dundee Scottish',
    ageBand: 'SENIOR',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Warm, unhurried East Coast Scottish elder',
  },
  {
    name: 'Finlay',
    referenceId: '75759b91a7044f9999e8967b19895e15',
    presentation: 'MASCULINE',
    regionAccent: 'West Highland Scottish',
    ageBand: 'SENIOR',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Low, weathered maritime Highland Scot',
  },
  {
    name: 'Arthur',
    referenceId: 'cabdae8e470b4d90b3fea57956460c6a',
    presentation: 'MASCULINE',
    regionAccent: 'Light Yorkshire',
    ageBand: 'SENIOR',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Practical, weathered light Yorkshire elder',
  },
  {
    name: 'Dave',
    referenceId: '0a2f7591bfb24419b2c940caa550c3db',
    presentation: 'MASCULINE',
    regionAccent: 'English Midlands',
    ageBand: 'MATURE',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Grounded, working-class English Midlands speaker',
  },
  {
    name: 'Cathal',
    referenceId: '3fdb457debb744ca9cfe9e2ce99a2deb',
    presentation: 'MASCULINE',
    regionAccent: 'Limerick Irish',
    ageBand: 'MATURE',
    registerClass: 'EVERYDAY_REGIONAL',
    characterTone: 'Warm, steady Irish tradesman or witness',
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

export function inferCharacterPresentation(
  profile: Pick<CharacterPublicProfile, 'fullName' | 'avatarConfig'> & { portraitPresentation?: 'FEMININE' | 'MASCULINE' }
): 'FEMININE' | 'MASCULINE' {
  if (profile.portraitPresentation === 'FEMININE' || profile.portraitPresentation === 'MASCULINE') {
    return profile.portraitPresentation;
  }
  const name = (profile.fullName || '').trim();
  if (/^(?:Mrs|Ms|Miss|Dame|Lady)\b/i.test(name) || /\b(?:Mrs|Ms|Dame|Lady)\s+Justice\b/i.test(name)) {
    return 'FEMININE';
  }
  if (/^(?:Mr|Sir|Lord)\b/i.test(name) || /\b(?:Mr|Lord)\s+Justice\b/i.test(name)) {
    return 'MASCULINE';
  }
  if (profile.avatarConfig?.fishVoiceReferenceId) {
    const known =
      FISH_LIVE3_VOICES.find((v) => v.referenceId === profile.avatarConfig.fishVoiceReferenceId) ||
      LEGACY_US_FISH_LIVE3_VOICES.find((v) => v.referenceId === profile.avatarConfig.fishVoiceReferenceId);
    if (known) return known.presentation;
  }
  if (profile.avatarConfig?.avatarId && FEMININE_AVATAR_IDS.has(profile.avatarConfig.avatarId)) {
    return 'FEMININE';
  }
  if (profile.avatarConfig?.voiceId && FEMININE_OPENAI_VOICES.has(profile.avatarConfig.voiceId)) {
    return 'FEMININE';
  }
  return 'MASCULINE';
}

function hashSeed32(seedStr: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i += 1) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function inferPreferredAgeBand(ageRange?: string): FishLive3VoicePreset['ageBand'] {
  const nums = (ageRange || '').match(/\d{2}/g)?.map(Number) || [];
  const avg = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : 42;
  if (avg >= 62) return 'SENIOR';
  if (avg >= 48) return 'MATURE';
  if (avg <= 31) return 'YOUNG_ADULT';
  return 'ADULT';
}

function scoreVoiceSuitability(
  voice: FishLive3VoicePreset,
  member: CharacterPublicProfile,
  targetAge: FishLive3VoicePreset['ageBand']
): number {
  let score = 0;
  if (member.courtRole === 'PRESIDING_JUDGE') {
    if (voice.registerClass === 'BENCH_AND_SILK') score += 50;
    if (voice.ageBand === 'SENIOR' || voice.ageBand === 'MATURE') score += 25;
  } else if (member.courtRole === 'OPPOSING_COUNSEL') {
    if (voice.registerClass === 'BENCH_AND_SILK') score += 45;
    else if (voice.registerClass === 'PROFESSIONAL_SPECIALIST') score += 30;
  } else if (member.courtRole === 'REFEREE_CLERK') {
    if (voice.registerClass === 'PROFESSIONAL_SPECIALIST' || voice.registerClass === 'BENCH_AND_SILK') {
      score += 40;
    }
  } else if (member.courtRole === 'NEUTRAL_EXPERT_OR_WITNESS') {
    if (voice.registerClass === 'PROFESSIONAL_SPECIALIST') score += 38;
    else if (voice.registerClass === 'EVERYDAY_REGIONAL') score += 22;
  } else {
    // Lay witnesses & accused: strongly favour regional variety (not all posh!)
    if (voice.registerClass === 'EVERYDAY_REGIONAL') score += 42;
    else if (voice.registerClass === 'PROFESSIONAL_SPECIALIST') score += 24;
  }

  if (voice.ageBand === targetAge) score += 20;
  else if (
    (targetAge === 'SENIOR' && voice.ageBand === 'MATURE') ||
    (targetAge === 'MATURE' && (voice.ageBand === 'SENIOR' || voice.ageBand === 'ADULT')) ||
    (targetAge === 'YOUNG_ADULT' && voice.ageBand === 'ADULT')
  ) {
    score += 10;
  }

  // Subtle heritage/regional cue matching where appropriate without stereotyping
  const bioBlob = `${member.fullName} ${member.titleOrOccupation || ''} ${member.publicBio || ''}`.toLowerCase();
  if (
    /\b(?:mac|mc|glasgow|edinburgh|aberdeen|dundee|highland|oban|clyde|firth|scots|scottish)\b/.test(bioBlob) &&
    voice.regionAccent.includes('Scottish')
  ) {
    score += 24;
  }
  if (
    /\b(?:o'|galway|dublin|limerick|cork|belfast|irish| Murphy|kelly|byrne|walsh|kavanagh|saoirse|cian|niamh)\b/i.test(
      bioBlob
    ) &&
    voice.regionAccent.includes('Irish')
  ) {
    score += 24;
  }
  if (
    /\b(?:york|leeds|sheffield|hull|whitby|scarborough|moor|dale)\b/.test(bioBlob) &&
    voice.regionAccent.includes('Yorkshire')
  ) {
    score += 22;
  }
  if (
    /\b(?:manchester|salford|lancashire|bolton|northern|liverpool|mersey)\b/.test(bioBlob) &&
    voice.regionAccent.includes('Manchester')
  ) {
    score += 22;
  }
  if (
    /\b(?:birmingham|coventry|leicester|nottingham|midlands|black country)\b/.test(bioBlob) &&
    voice.regionAccent.includes('Midlands')
  ) {
    score += 22;
  }

  return score;
}

/**
 * Section A (#2): Deterministically assigns EVERY cast member (Judge, Opposing Counsel, Clerk,
 * Accused, Experts, and Lay Witnesses) ONE fixed, collision-free British/regional Fish voice
 * used identically across Duplex live interviews, courtroom examination, and TTS speeches/rulings.
 * Preserves any explicitly saved `fishVoiceReferenceId` on existing/archived cases.
 */
export function resolveFishLive3VoiceForCharacter(
  profile: CharacterPublicProfile,
  cast: CharacterPublicProfile[],
  caseSalt = ''
): FishLive3VoicePreset {
  if (profile.avatarConfig?.fishVoiceReferenceId) {
    const exact =
      FISH_LIVE3_VOICES.find((v) => v.referenceId === profile.avatarConfig.fishVoiceReferenceId) ||
      LEGACY_US_FISH_LIVE3_VOICES.find(
        (v) => v.referenceId === profile.avatarConfig.fishVoiceReferenceId
      );
    if (exact) return exact;
  }

  // Sort cast in deterministic court-role priority so Bench -> Silk -> Clerk -> Experts -> Witnesses
  // lock unique voices without collisions across the entire case.
  const rolePriority: Record<CharacterPublicProfile['courtRole'], number> = {
    PRESIDING_JUDGE: 0,
    OPPOSING_COUNSEL: 1,
    REFEREE_CLERK: 2,
    NEUTRAL_EXPERT_OR_WITNESS: 3,
    CLIENT_ACCUSED: 4,
    PROSECUTION_WITNESS: 5,
    DEFENCE_WITNESS: 6,
  };

  const orderedCast = [...(cast.length > 0 ? cast : [profile])].sort((a, b) => {
    const pa = rolePriority[a.courtRole] ?? 9;
    const pb = rolePriority[b.courtRole] ?? 9;
    if (pa !== pb) return pa - pb;
    return a.characterId.localeCompare(b.characterId);
  });
  if (!orderedCast.some((c) => c.characterId === profile.characterId)) {
    orderedCast.push(profile);
  }

  const usedIds = new Set<string>();
  for (const member of orderedCast) {
    if (member.avatarConfig?.fishVoiceReferenceId) {
      usedIds.add(member.avatarConfig.fishVoiceReferenceId);
    }
  }

  for (const member of orderedCast) {
    if (member.avatarConfig?.fishVoiceReferenceId) {
      const pre =
        FISH_LIVE3_VOICES.find((v) => v.referenceId === member.avatarConfig.fishVoiceReferenceId) ||
        LEGACY_US_FISH_LIVE3_VOICES.find(
          (v) => v.referenceId === member.avatarConfig.fishVoiceReferenceId
        );
      if (pre && member.characterId === profile.characterId) {
        return pre;
      }
      continue;
    }

    const assignedFace = getStockPortraitByUrl(
      member.avatarConfig?.posterUrl || member.avatarConfig?.fallbackPortraitUrl
    );
    const pres = assignedFace ? assignedFace.presentation : inferCharacterPresentation(member);
    const samePresPool = FISH_LIVE3_VOICES.filter((v) => v.presentation === pres);
    const availablePool = samePresPool.filter((v) => !usedIds.has(v.referenceId));
    const candidatePool = availablePool.length > 0 ? availablePool : samePresPool;
    const faceAgeBand: 'YOUNG_ADULT' | 'ADULT' | 'MATURE' | 'SENIOR' | undefined = assignedFace
      ? assignedFace.ageBand === '30s'
        ? 'YOUNG_ADULT'
        : assignedFace.ageBand === '40s'
          ? 'ADULT'
          : assignedFace.ageBand === '50s'
            ? 'MATURE'
            : 'SENIOR'
      : undefined;
    const targetAge = faceAgeBand || inferPreferredAgeBand(member.ageRange);
    const memberHash = hashSeed32(`${caseSalt}:${member.characterId}:${member.fullName}`);

    const ranked = [...candidatePool].sort((va, vb) => {
      const sa = scoreVoiceSuitability(va, member, targetAge) + (hashSeed32(`${memberHash}:${va.referenceId}`) % 17);
      const sb = scoreVoiceSuitability(vb, member, targetAge) + (hashSeed32(`${memberHash}:${vb.referenceId}`) % 17);
      return sb - sa;
    });

    const chosen = ranked[0]!;
    usedIds.add(chosen.referenceId);
    if (member.characterId === profile.characterId) {
      return chosen;
    }
  }

  const fallbackFace = getStockPortraitByUrl(
    profile.avatarConfig?.posterUrl || profile.avatarConfig?.fallbackPortraitUrl
  );
  const fallbackPres = fallbackFace ? fallbackFace.presentation : inferCharacterPresentation(profile);
  return FISH_LIVE3_VOICES.find((v) => v.presentation === fallbackPres) || FISH_LIVE3_VOICES[0]!;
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
    fishAudio: {
      configured: Boolean(getProviderKey('FISH_API_KEY')),
    },
    qwenCritic: {
      configured: Boolean(getProviderKey('QWEN_API_KEY')),
    },
  };
}

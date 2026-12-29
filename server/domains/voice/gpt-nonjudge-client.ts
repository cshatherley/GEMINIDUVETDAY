/**
 * THE RECORD STANDS — Isolated Non-Judge GPT-6 Reasoning Client
 *
 * SECURITY BOUNDARY:
 * - Powers witness dialogue (Fish Live 3 Duplex + text fallback), Senior Clerk Referee/Mentor,
 *   Opposing Counsel turns, and Umpire case compilation when a case is locked to `thinkingProvider: 'GPT'`.
 * - Physically separate from `server/domains/judge/gpt-judge.ts`:
 *   ZERO shared OpenAI client instance, ZERO shared cache keys, ZERO cross-imports!
 * - Official OpenAI GPT-6 Models (`https://platform.openai.com/docs/models`):
 *   - Fast Witness & Turn Model: `gpt-6.1-terra` ($1/$5 per MTok, $0.05/MTok cached read, `reasoning: 'none'`)
 *   - Strong Architect / Referee / Speech Model: `gpt-6.2-sol` ($2/$10 per MTok, $0.10/MTok cached read, `reasoning: 'low' | 'medium'`)
 * - Official GPT-6 Prompt Caching (`https://platform.openai.com/docs/guides/prompt-caching`):
 *   - Reusable persona/dossier/rules prefix placed inside a `developer` input block marked with
 *     `prompt_cache_breakpoint: { mode: 'explicit' }` (NOT top-level `instructions`, which GPT-6.2 bills uncached),
 *     paired with role-scoped `prompt_cache_key` and `prompt_cache_options: { mode: 'implicit', ttl: '30m' }`.
 */

import OpenAI from 'openai';
import type { DuplexTextRules } from 'fish-audio';
import {
  isStructurallyCompleteProse,
  mergeContinuationWithoutDuplication,
  stripAllStageDirections,
} from '../../../src/shared/completion-utils.js';
import { SERVER_CONFIG, getProviderKey } from '../../config.js';
import {
  CaseProviderUnavailableError,
  assertWithinDailySpendLimit,
  recordProviderUsage,
} from '../../security/session-auth.js';
import {
  LlmOutputTruncatedError,
  buildFishLive3SpokenFormattingDirective,
  createStreamingStageDirectionStripper,
  stripStageDirectionsForSpeech,
  type ConversationTurnMessage,
} from './claude-nonjudge-client.js';

interface GptPricingRates {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadMultiplier: number; // 0.05x on GPT-6.3 Astra, GPT-6.2 Sol, GPT-6.1 Terra
  cacheWriteMultiplier: number; // 1.25x for 30m TTL
}

function getGptPricingForModel(model: string): GptPricingRates {
  if (model.includes('6.3-astra')) {
    return {
      inputPerMTok: 8.0,
      outputPerMTok: 40.0,
      cacheReadMultiplier: 0.05,
      cacheWriteMultiplier: 1.25,
    };
  }
  if (model.includes('6.2-sol') || model.includes('6.1-sol')) {
    return {
      inputPerMTok: 2.0,
      outputPerMTok: 10.0,
      cacheReadMultiplier: 0.05,
      cacheWriteMultiplier: 1.25,
    };
  }
  if (model.includes('6.1-terra') || model.includes('5.6-terra')) {
    return {
      inputPerMTok: 1.0,
      outputPerMTok: 5.0,
      cacheReadMultiplier: 0.05,
      cacheWriteMultiplier: 1.25,
    };
  }
  return {
    inputPerMTok: 2.0,
    outputPerMTok: 10.0,
    cacheReadMultiplier: 0.05,
    cacheWriteMultiplier: 1.25,
  };
}

export function computeGptCachedCostUsd(params: {
  model: string;
  inputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}): number {
  const rates = getGptPricingForModel(params.model);
  const cached = Math.max(0, Math.min(params.inputTokens, params.cachedTokens));
  const remainingAfterCached = Math.max(0, params.inputTokens - cached);
  const cacheWrite = Math.max(0, Math.min(remainingAfterCached, params.cacheWriteTokens));
  const uncached = Math.max(0, remainingAfterCached - cacheWrite);

  const inputCost =
    uncached * rates.inputPerMTok +
    cacheWrite * rates.inputPerMTok * rates.cacheWriteMultiplier +
    cached * rates.inputPerMTok * rates.cacheReadMultiplier;
  const outputCost = Math.max(0, params.outputTokens) * rates.outputPerMTok;
  return Number(((inputCost + outputCost) / 1_000_000).toFixed(6));
}

function getRequiredDedicatedOpenAiKey(): string {
  const apiKey = getProviderKey('OPENAI_API_KEY');
  if (!apiKey || !apiKey.trim()) {
    throw new CaseProviderUnavailableError('GPT', 'OpenAI API key is not configured');
  }
  return apiKey;
}

function extractJsonObject<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('GPT did not return a valid JSON object.');
  }
}

/**
 * Recursively enforces OpenAI Structured Outputs strict schema rules (`additionalProperties: false`
 * and every property key listed in `required` on every `object` node) so arbitrary Umpire/Referee
 * JSON schemas validate cleanly under `strict: true`.
 */
export function normalizeStrictOpenAiJsonSchema(
  schema: Record<string, unknown>
): Record<string, unknown> {
  const clone = structuredClone(schema) as Record<string, unknown>;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (obj.type === 'object' && obj.properties && typeof obj.properties === 'object') {
      const props = obj.properties as Record<string, unknown>;
      obj.additionalProperties = false;
      obj.required = Object.keys(props);
      for (const val of Object.values(props)) walk(val);
    }
    if (obj.items) walk(obj.items);
    if (obj.anyOf) walk(obj.anyOf);
    if (obj.oneOf) walk(obj.oneOf);
    if (obj.$defs && typeof obj.$defs === 'object') {
      for (const val of Object.values(obj.$defs as Record<string, unknown>)) walk(val);
    }
  };
  walk(clone);
  return clone;
}

/**
 * Streams a role-scoped witness/client reply from `gpt-6.1-terra` (`reasoning: 'none'`) directly
 * into Fish Live 3 `call.replyText(...)`, with prompt caching on the persona+exhibit prefix,
 * stage-direction stripping, and non-duplicating sentence completion integrity.
 */
export async function streamGptDuplexWitnessReply(params: {
  caseId: string;
  characterId?: string;
  basePersonaInstructions: string;
  shownExhibitDigests?: string[];
  textRules?: DuplexTextRules;
  history: ConversationTurnMessage[];
  currentUserQuestion: string;
  abortSignal: AbortSignal;
  onTextChunk: (chunk: string) => Promise<void>;
}): Promise<{ fullGeneratedText: string }> {
  await assertWithinDailySpendLimit();
  const apiKey = getRequiredDedicatedOpenAiKey();
  const model = SERVER_CONFIG.models.gptFastWitnessModel;
  const client = new OpenAI({ apiKey, timeout: 45_000, maxRetries: 1 });

  const developerBlockText = [
    params.basePersonaInstructions,
    buildFishLive3SpokenFormattingDirective(params.textRules),
    ...(params.shownExhibitDigests && params.shownExhibitDigests.length > 0
      ? [
          `ADDITIONAL EXHIBITS PLACED ON THE WITNESS LECTERN:\n${params.shownExhibitDigests.join('\n\n')}`,
        ]
      : []),
  ].join('\n\n');

  const cacheKey = `trs:witness:${params.caseId}:${params.characterId || 'active'}`;
  const historyItems = params.history.slice(-160).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const startMs = Date.now();
  const stageStripper = createStreamingStageDirectionStripper();
  let fullSpokenText = '';
  let pendingClause = '';
  let totalInTok = 0;
  let totalCachedTok = 0;
  let totalCacheWriteTok = 0;
  let totalOutTok = 0;
  let hitMaxTokens = false;

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stream = await (client.responses.create as any)(
      {
        model,
        stream: true,
        reasoning: { effort: 'none' },
        max_output_tokens: 1800,
        prompt_cache_key: cacheKey,
        prompt_cache_options: { mode: 'implicit', ttl: '30m' },
        input: [
          {
            role: 'developer',
            content: [
              {
                type: 'input_text',
                text: developerBlockText,
                prompt_cache_breakpoint: { mode: 'explicit' },
              },
            ],
          },
          ...historyItems,
          { role: 'user', content: params.currentUserQuestion },
        ],
      },
      { signal: params.abortSignal }
    );

    for await (const ev of stream) {
      if (params.abortSignal.aborted) break;
      if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
        const cleanPiece = stageStripper.pushDelta(ev.delta);
        if (!cleanPiece) continue;
        fullSpokenText += cleanPiece;
        pendingClause += cleanPiece;
        if (
          pendingClause.length >= 24 &&
          (/[\s.,?!]$/.test(pendingClause) || Buffer.byteLength(pendingClause, 'utf8') >= 600)
        ) {
          const toSend = pendingClause;
          pendingClause = '';
          await params.onTextChunk(toSend);
        }
      } else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') {
        const u = ev.response?.usage;
        totalInTok += u?.input_tokens ?? 0;
        totalCachedTok += u?.input_tokens_details?.cached_tokens ?? 0;
        totalCacheWriteTok += u?.input_tokens_details?.cache_write_tokens ?? 0;
        totalOutTok += u?.output_tokens ?? 0;
        if (ev.type === 'response.incomplete' || ev.response?.status === 'incomplete') {
          hitMaxTokens = true;
        }
      }
    }
  } catch (err) {
    if (params.abortSignal.aborted) {
      return { fullGeneratedText: stripAllStageDirections(fullSpokenText) };
    }
    throw new CaseProviderUnavailableError(
      'GPT',
      err instanceof Error ? err.message : 'OpenAI witness stream failed'
    );
  }

  stageStripper.flushRemainder();

  for (
    let attempt = 0;
    attempt < 2 &&
    !params.abortSignal.aborted &&
    fullSpokenText.trim().length > 12 &&
    (hitMaxTokens || !isStructurallyCompleteProse(fullSpokenText));
    attempt += 1
  ) {
    try {
      const beforeMerge = fullSpokenText;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tailResp = await (client.responses.create as any)(
        {
          model,
          reasoning: { effort: 'none' },
          max_output_tokens: 450,
          prompt_cache_key: cacheKey,
          prompt_cache_options: { mode: 'implicit', ttl: '30m' },
          input: [
            {
              role: 'developer',
              content: [
                {
                  type: 'input_text',
                  text: developerBlockText,
                  prompt_cache_breakpoint: { mode: 'explicit' },
                },
              ],
            },
            ...historyItems,
            { role: 'user', content: params.currentUserQuestion },
            { role: 'assistant', content: fullSpokenText.trimEnd() },
            {
              role: 'user',
              content:
                '[SYSTEM CONTINUATION: Your previous spoken reply cut off before completion. Output ONLY the exact remaining characters/words from the cut point so the answer finishes naturally in character, with ZERO repetition and NO stage directions.]',
            },
          ],
        },
        { signal: params.abortSignal }
      );
      const u = tailResp.usage;
      totalInTok += u?.input_tokens ?? 0;
      totalCachedTok += u?.input_tokens_details?.cached_tokens ?? 0;
      totalCacheWriteTok += u?.input_tokens_details?.cache_write_tokens ?? 0;
      totalOutTok += u?.output_tokens ?? 0;
      hitMaxTokens = tailResp.status === 'incomplete';
      const tailClean = stripStageDirectionsForSpeech(tailResp.output_text || '');
      if (!tailClean) break;
      const merged = mergeContinuationWithoutDuplication(beforeMerge, tailClean);
      const newlyAddedSuffix = merged.startsWith(beforeMerge.trimEnd())
        ? merged.slice(beforeMerge.trimEnd().length)
        : ` ${tailClean}`;
      fullSpokenText = merged;
      if (newlyAddedSuffix.trim()) {
        pendingClause += newlyAddedSuffix;
      }
    } catch {
      break;
    }
  }

  if (!params.abortSignal.aborted && pendingClause.trim().length > 0) {
    await params.onTextChunk(pendingClause);
    pendingClause = '';
  }

  if (totalInTok > 0 || totalOutTok > 0) {
    const estUsd = computeGptCachedCostUsd({
      model,
      inputTokens: totalInTok,
      cachedTokens: totalCachedTok,
      cacheWriteTokens: totalCacheWriteTok,
      outputTokens: totalOutTok,
    });
    void recordProviderUsage({
      caseId: params.caseId,
      provider: 'openai',
      operation: 'fish_live3_gpt_witness_turn',
      model,
      inputTokens: totalInTok,
      cachedInputTokens: totalCachedTok,
      cacheWriteInputTokens: totalCacheWriteTok,
      outputTokens: totalOutTok,
      estimatedCostUsd: estUsd,
      latencyMs: Date.now() - startMs,
    }).catch(() => undefined);
  }

  return { fullGeneratedText: stripAllStageDirections(fullSpokenText) };
}

/**
 * Multi-turn Character Text Interview / Examination Completion (`gpt-6.1-terra`, `reasoning: 'none'`).
 */
export async function generateCompleteGptCharacterTextReply(params: {
  caseId: string;
  characterId?: string;
  systemPrompt: string;
  history: ConversationTurnMessage[];
  currentUserQuestion: string;
  maxTokens?: number;
}): Promise<string> {
  await assertWithinDailySpendLimit();
  const apiKey = getRequiredDedicatedOpenAiKey();
  const model = SERVER_CONFIG.models.gptFastWitnessModel;
  const client = new OpenAI({ apiKey, timeout: 60_000, maxRetries: 1 });
  const cacheKey = `trs:witness:${params.caseId}:${params.characterId || 'text'}`;
  const historyItems = params.history.slice(-160).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const startMs = Date.now();
  let resp;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resp = await (client.responses.create as any)({
      model,
      reasoning: { effort: 'none' },
      max_output_tokens: params.maxTokens || 1800,
      prompt_cache_key: cacheKey,
      prompt_cache_options: { mode: 'implicit', ttl: '30m' },
      input: [
        {
          role: 'developer',
          content: [
            {
              type: 'input_text',
              text: params.systemPrompt,
              prompt_cache_breakpoint: { mode: 'explicit' },
            },
          ],
        },
        ...historyItems,
        { role: 'user', content: params.currentUserQuestion },
      ],
    });
  } catch (err) {
    throw new CaseProviderUnavailableError(
      'GPT',
      err instanceof Error ? err.message : 'OpenAI witness request failed'
    );
  }

  let outText = stripAllStageDirections(resp.output_text || '');
  let inTok = resp.usage?.input_tokens ?? 0;
  let cachedTok = resp.usage?.input_tokens_details?.cached_tokens ?? 0;
  let cacheWriteTok = resp.usage?.input_tokens_details?.cache_write_tokens ?? 0;
  let outTok = resp.usage?.output_tokens ?? 0;
  let hitMax = resp.status === 'incomplete';

  for (
    let attempt = 0;
    attempt < 2 &&
    outText.length > 8 &&
    (hitMax || !isStructurallyCompleteProse(outText));
    attempt += 1
  ) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cont = await (client.responses.create as any)({
      model,
      reasoning: { effort: 'none' },
      max_output_tokens: 600,
      prompt_cache_key: cacheKey,
      prompt_cache_options: { mode: 'implicit', ttl: '30m' },
      input: [
        {
          role: 'developer',
          content: [
            {
              type: 'input_text',
              text: params.systemPrompt,
              prompt_cache_breakpoint: { mode: 'explicit' },
            },
          ],
        },
        ...historyItems,
        { role: 'user', content: params.currentUserQuestion },
        { role: 'assistant', content: outText },
        {
          role: 'user',
          content:
            '[SYSTEM CONTINUATION: Your previous answer cut off before completion. Output ONLY the remaining words from the exact cut point so every sentence finishes naturally in character, with ZERO repetition and NO stage directions.]',
        },
      ],
    });
    inTok += cont.usage?.input_tokens ?? 0;
    cachedTok += cont.usage?.input_tokens_details?.cached_tokens ?? 0;
    cacheWriteTok += cont.usage?.input_tokens_details?.cache_write_tokens ?? 0;
    outTok += cont.usage?.output_tokens ?? 0;
    hitMax = cont.status === 'incomplete';
    const tail = stripAllStageDirections(cont.output_text || '');
    if (!tail) break;
    outText = mergeContinuationWithoutDuplication(outText, tail);
  }

  await recordProviderUsage({
    caseId: params.caseId,
    provider: 'openai',
    operation: 'persona_text_fallback_turn',
    model,
    inputTokens: inTok,
    cachedInputTokens: cachedTok,
    cacheWriteInputTokens: cacheWriteTok,
    outputTokens: outTok,
    estimatedCostUsd: computeGptCachedCostUsd({
      model,
      inputTokens: inTok,
      cachedTokens: cachedTok,
      cacheWriteTokens: cacheWriteTok,
      outputTokens: outTok,
    }),
    latencyMs: Date.now() - startMs,
  });

  if (!isStructurallyCompleteProse(outText)) {
    throw new LlmOutputTruncatedError(
      'GPT character response remained incomplete after continuation recovery.'
    );
  }

  return outText;
}

/**
 * Stateless Non-Judge GPT Text Completion (`STRONG` = `gpt-6.2-sol`, `FAST` = `gpt-6.1-terra`).
 */
export async function callGptNonJudgeText(params: {
  caseId?: string;
  operation: string;
  tier?: 'FAST' | 'STRONG';
  cacheScope?: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  allowIncompleteFragment?: boolean;
}): Promise<string> {
  await assertWithinDailySpendLimit();
  const apiKey = getRequiredDedicatedOpenAiKey();
  const tier = params.tier || 'STRONG';
  const model =
    tier === 'FAST' ? SERVER_CONFIG.models.gptFastWitnessModel : SERVER_CONFIG.models.gptStrongModel;
  const reasoningEffort = tier === 'FAST' ? 'none' : 'low';
  const cacheKey = params.cacheScope || `trs:text:${params.caseId || 'global'}:${params.operation}`;

  const client = new OpenAI({ apiKey, timeout: 75_000, maxRetries: 1 });
  const startMs = Date.now();
  let resp;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resp = await (client.responses.create as any)({
      model,
      reasoning: { effort: reasoningEffort },
      max_output_tokens: params.maxTokens || 2400,
      prompt_cache_key: cacheKey,
      prompt_cache_options: { mode: 'implicit', ttl: '30m' },
      input: [
        {
          role: 'developer',
          content: [
            {
              type: 'input_text',
              text: params.systemPrompt,
              prompt_cache_breakpoint: { mode: 'explicit' },
            },
          ],
        },
        { role: 'user', content: params.userPrompt },
      ],
    });
  } catch (err) {
    throw new CaseProviderUnavailableError(
      'GPT',
      err instanceof Error ? err.message : 'OpenAI request failed'
    );
  }

  let outText = stripAllStageDirections(resp.output_text || '');
  let inTok = resp.usage?.input_tokens ?? 0;
  let cachedTok = resp.usage?.input_tokens_details?.cached_tokens ?? 0;
  let cacheWriteTok = resp.usage?.input_tokens_details?.cache_write_tokens ?? 0;
  let outTok = resp.usage?.output_tokens ?? 0;
  let hitMax = resp.status === 'incomplete';

  for (
    let attempt = 0;
    attempt < 2 &&
    !params.allowIncompleteFragment &&
    outText.length > 8 &&
    (hitMax || !isStructurallyCompleteProse(outText));
    attempt += 1
  ) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cont = await (client.responses.create as any)({
      model,
      reasoning: { effort: reasoningEffort },
      max_output_tokens: 1000,
      prompt_cache_key: cacheKey,
      prompt_cache_options: { mode: 'implicit', ttl: '30m' },
      input: [
        {
          role: 'developer',
          content: [
            {
              type: 'input_text',
              text: params.systemPrompt,
              prompt_cache_breakpoint: { mode: 'explicit' },
            },
          ],
        },
        { role: 'user', content: params.userPrompt },
        { role: 'assistant', content: outText },
        {
          role: 'user',
          content:
            '[SYSTEM CONTINUATION: Your speech or response cut off mid-word or mid-sentence. Output ONLY the remaining characters/words starting from the exact cut point to conclude naturally, with ZERO repetition of prior paragraphs and NO stage directions.]',
        },
      ],
    });
    inTok += cont.usage?.input_tokens ?? 0;
    cachedTok += cont.usage?.input_tokens_details?.cached_tokens ?? 0;
    cacheWriteTok += cont.usage?.input_tokens_details?.cache_write_tokens ?? 0;
    outTok += cont.usage?.output_tokens ?? 0;
    hitMax = cont.status === 'incomplete';
    const tail = stripAllStageDirections(cont.output_text || '');
    if (!tail) break;
    outText = mergeContinuationWithoutDuplication(outText, tail);
  }

  await recordProviderUsage({
    caseId: params.caseId,
    provider: 'openai',
    operation: params.operation,
    model,
    inputTokens: inTok,
    cachedInputTokens: cachedTok,
    cacheWriteInputTokens: cacheWriteTok,
    outputTokens: outTok,
    estimatedCostUsd: computeGptCachedCostUsd({
      model,
      inputTokens: inTok,
      cachedTokens: cachedTok,
      cacheWriteTokens: cacheWriteTok,
      outputTokens: outTok,
    }),
    latencyMs: Date.now() - startMs,
  });

  if (!params.allowIncompleteFragment && !isStructurallyCompleteProse(outText)) {
    throw new LlmOutputTruncatedError(
      `Incomplete GPT text generation for ${params.operation} after continuation recovery.`
    );
  }

  return outText;
}

/**
 * Stateless Non-Judge GPT Structured JSON Completion (`STRONG` = `gpt-6.2-sol`, `FAST` = `gpt-6.1-terra`).
 */
export async function callGptNonJudgeJson<T>(params: {
  caseId?: string;
  jobId?: string;
  operation: string;
  tier: 'FAST' | 'ARCHITECT';
  cacheScope?: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  jsonSchema?: Record<string, unknown>;
  schemaName?: string;
}): Promise<{ parsed: T; costUsd: number }> {
  await assertWithinDailySpendLimit();
  const apiKey = getRequiredDedicatedOpenAiKey();
  const isArchitect = params.tier === 'ARCHITECT';
  const model = isArchitect
    ? SERVER_CONFIG.models.gptStrongModel
    : SERVER_CONFIG.models.gptFastWitnessModel;
  const reasoningEffort = isArchitect ? 'low' : 'none';
  const cacheKey =
    params.cacheScope ||
    `trs:json:${params.jobId || params.caseId || 'global'}:${isArchitect ? 'arch' : 'fast'}`;

  const client = new OpenAI({
    apiKey,
    timeout: isArchitect ? 210_000 : 50_000,
    maxRetries: isArchitect ? 2 : 1,
  });
  const startMs = Date.now();
  const textFormat = params.jsonSchema
    ? {
        type: 'json_schema',
        name: (params.schemaName || params.operation || 'structured_output')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 60),
        strict: true,
        schema: normalizeStrictOpenAiJsonSchema(params.jsonSchema),
      }
    : { type: 'json_object' };

  let resp;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resp = await (client.responses.create as any)({
      model,
      reasoning: { effort: reasoningEffort },
      max_output_tokens: params.maxTokens || (isArchitect ? 22_000 : 1200),
      prompt_cache_key: cacheKey,
      prompt_cache_options: { mode: 'implicit', ttl: '30m' },
      text: { format: textFormat },
      input: [
        {
          role: 'developer',
          content: [
            {
              type: 'input_text',
              text: `${params.systemPrompt}\n\nIMPORTANT: Return ONLY a single valid RFC-8259 JSON object matching the requested schema.`,
              prompt_cache_breakpoint: { mode: 'explicit' },
            },
          ],
        },
        { role: 'user', content: params.userPrompt },
      ],
    });
  } catch (err) {
    throw new CaseProviderUnavailableError(
      'GPT',
      err instanceof Error ? err.message : 'OpenAI JSON completion failed'
    );
  }

  let rawJson = resp.output_text || '';
  let inTok = resp.usage?.input_tokens ?? 0;
  let cachedTok = resp.usage?.input_tokens_details?.cached_tokens ?? 0;
  let cacheWriteTok = resp.usage?.input_tokens_details?.cache_write_tokens ?? 0;
  let outTok = resp.usage?.output_tokens ?? 0;

  if (resp.status === 'incomplete') {
    throw new LlmOutputTruncatedError(
      `GPT output truncated at max_output_tokens during ${params.operation} (${outTok} tokens).`
    );
  }

  const costUsd = computeGptCachedCostUsd({
    model,
    inputTokens: inTok,
    cachedTokens: cachedTok,
    cacheWriteTokens: cacheWriteTok,
    outputTokens: outTok,
  });

  await recordProviderUsage({
    caseId: params.caseId,
    jobId: params.jobId,
    provider: 'openai',
    operation: params.operation,
    model,
    inputTokens: inTok,
    cachedInputTokens: cachedTok,
    cacheWriteInputTokens: cacheWriteTok,
    outputTokens: outTok,
    estimatedCostUsd: costUsd,
    latencyMs: Date.now() - startMs,
  });

  return {
    parsed: extractJsonObject<T>(rawJson),
    costUsd,
  };
}

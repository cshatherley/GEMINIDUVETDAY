/**
 * THE RECORD STANDS — Isolated Non-Judge GPT-6 Reasoning Client
 *
 * SECURITY BOUNDARY:
 * - Powers witness dialogue (Fish Live 3 Duplex + text fallback), Senior Clerk Referee/Mentor,
 *   Opposing Counsel turns, and Umpire case compilation when a case is locked to `thinkingProvider: 'GPT'`.
 * - Physically separate from `server/domains/judge/gpt-judge.ts`:
 *   ZERO shared OpenAI client instance, ZERO shared cache keys, ZERO cross-imports!
 * - Official OpenAI GPT-6 Models (`https://developers.openai.com/api/docs/models`):
 *   - Fast Witness & Turn Model: `gpt-6.1-terra` ($1/$5 per MTok, $0.05/MTok cached read, `reasoning: 'none'`)
 *   - Strong Architect / Referee / Speech Model: `gpt-6.2-sol` ($2/$10 per MTok, $0.10/MTok cached read, `reasoning: 'low' | 'medium'`)
 * - Official GPT-6 Prompt Caching (`https://developers.openai.com/api/docs/guides/prompt-caching`):
 *   - Reusable persona/dossier/rules prefix placed inside a `developer` input block marked with
 *     `prompt_cache_breakpoint: { mode: 'explicit' }`, paired with role-scoped `prompt_cache_key`
 *     and `prompt_cache_options: { mode: 'implicit', ttl: '30m' }`.
 */

import crypto from 'node:crypto';
import OpenAI from 'openai';
import type { DuplexTextRules } from 'fish-audio';
import {
  COURTROOM_HOMOGRAPH_AVOIDANCE_RULE,
  isStructurallyCompleteProse,
  mergeContinuationWithoutDuplication,
  rewordCourtroomHomographs,
  shouldFlushDuplexSentenceChunk,
  stripAllStageDirections,
} from '../../../src/shared/completion-utils.js';
import { SERVER_CONFIG, getDedicatedGameProviderKey } from '../../config.js';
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

/**
 * OpenAI enforces a strict 64-character ceiling on `prompt_cache_key`.
 * Clamps longer role-scoped cache keys deterministically to 64 characters via SHA-256 suffix.
 */
export function buildSafeOpenAiPromptCacheKey(rawKey: string): string {
  if (rawKey.length <= 64) return rawKey;
  const digest = crypto.createHash('sha256').update(rawKey).digest('hex').slice(0, 16);
  return `${rawKey.slice(0, 47)}:${digest}`;
}

interface GptPricingRates {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadMultiplier: number; // 0.05x on GPT-6.3 Astra, GPT-6.2 Sol, GPT-6.1 Terra
  cacheWriteMultiplier: number; // 1.25x for 30m TTL
}

function getGptPricingForModel(model: string): GptPricingRates {
  if (model.includes('6.3-astra') || model.includes('6.2-astra')) {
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
  const apiKey = getDedicatedGameProviderKey('OPENAI_API_KEY');
  if (!apiKey || !apiKey.trim()) {
    throw new CaseProviderUnavailableError(
      'GPT',
      'Dedicated game OpenAI API key is not configured'
    );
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
 * and every property key listed in `required` on every `object` node) so Umpire/Referee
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
      const origRequired = new Set(
        Array.isArray(obj.required) ? (obj.required as string[]) : []
      );
      obj.additionalProperties = false;
      obj.required = Object.keys(props);
      for (const [key, val] of Object.entries(props)) {
        walk(val);
        if (!origRequired.has(key) && val && typeof val === 'object') {
          const propObj = val as Record<string, unknown>;
          if (typeof propObj.type === 'string' && propObj.type !== 'null') {
            propObj.type = [propObj.type, 'null'];
          } else if (Array.isArray(propObj.type) && !propObj.type.includes('null')) {
            propObj.type = [...propObj.type, 'null'];
          }
        }
      }
    }
    if (obj.items) walk(obj.items);
    if (Array.isArray(obj.anyOf)) for (const item of obj.anyOf) walk(item);
    if (Array.isArray(obj.oneOf)) for (const item of obj.oneOf) walk(item);
    if (Array.isArray(obj.allOf)) for (const item of obj.allOf) walk(item);
  };
  walk(clone);
  return clone;
}

function hasOpenAiModelRefusal(resp: unknown): boolean {
  if (!resp || typeof resp !== 'object') return false;
  const output = (resp as { output?: unknown }).output;
  if (!Array.isArray(output)) return false;
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      const p = part as { type?: string; refusal?: unknown };
      if (p.type === 'refusal' || (typeof p.refusal === 'string' && p.refusal.length > 0)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Streams a live witness reply via `gpt-6.1-terra` (`reasoning: { effort: 'none' }`) directly into
 * Fish Live 3 Duplex (`duplexStream.replyText`), keeping Fish voices 100% unchanged while caching
 * the witness persona + signed statement + shown exhibits across turns.
 * Retries once on empty/refusal (B3) and never adds invented sentences to a finished answer (Review Point 2).
 */
export async function streamGptDuplexWitnessReply(params: {
  caseId: string;
  characterId?: string;
  basePersonaInstructions: string;
  textRules?: DuplexTextRules | null;
  history: ConversationTurnMessage[];
  currentUserQuestion: string;
  abortSignal: AbortSignal;
  onTextChunk: (cleanSpokenChunk: string) => Promise<void>;
}): Promise<{ fullGeneratedText: string }> {
  await assertWithinDailySpendLimit();
  const apiKey = getRequiredDedicatedOpenAiKey();
  const model = SERVER_CONFIG.models.gptFastWitnessModel;
  const client = new OpenAI({ apiKey, timeout: 60_000, maxRetries: 0 });

  const developerBlockText = `${params.basePersonaInstructions}\n\n${buildFishLive3SpokenFormattingDirective(params.textRules)}`;
  const cacheKey = buildSafeOpenAiPromptCacheKey(
    `trs:witness:${params.caseId}:${params.characterId || 'live'}`
  );
  const historyItems = params.history.slice(-160).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  let totalInTok = 0;
  let totalCachedTok = 0;
  let totalCacheWriteTok = 0;
  let totalOutTok = 0;
  const startMs = Date.now();
  let lastUpstreamErr: unknown = null;
  let usageRecorded = false;
  let sawUpstreamError = false;

  const recordAccumulatedGptDuplexUsage = async (): Promise<void> => {
    if (usageRecorded || (totalInTok <= 0 && totalOutTok <= 0 && !sawUpstreamError)) return;
    usageRecorded = true;
    const estUsd = computeGptCachedCostUsd({
      model,
      inputTokens: totalInTok,
      cachedTokens: totalCachedTok,
      cacheWriteTokens: totalCacheWriteTok,
      outputTokens: totalOutTok,
    });
    await recordProviderUsage({
      caseId: params.caseId,
      provider: 'openai',
      operation:
        totalInTok <= 0 && totalOutTok <= 0
          ? 'fish_live3_gpt_witness_turn_failed'
          : 'fish_live3_gpt_witness_turn',
      model,
      inputTokens: totalInTok,
      cachedInputTokens: totalCachedTok,
      cacheWriteInputTokens: totalCacheWriteTok,
      outputTokens: totalOutTok,
      estimatedCostUsd: estUsd,
      latencyMs: Date.now() - startMs,
    }).catch(() => undefined);
  };

  for (let retryAttempt = 0; retryAttempt < 2; retryAttempt += 1) {
    const stageStripper = createStreamingStageDirectionStripper();
    let fullSpokenText = '';
    let pendingClause = '';
    let emittedFinalText = '';
    let chunksSentCount = 0;
    let hitMaxTokens = false;
    let sawRefusal = false;
    let recoveryErrored = false;

    let attemptInTok = 0;
    let attemptCachedTok = 0;
    let attemptCacheWriteTok = 0;
    let attemptOutTok = 0;

    const commitAttemptUsage = () => {
      if (attemptOutTok === 0 && fullSpokenText.trim().length > 0) {
        attemptOutTok = Math.max(1, Math.ceil(Buffer.byteLength(fullSpokenText, 'utf8') / 4));
      }
      if (attemptInTok === 0 && attemptOutTok > 0) {
        attemptInTok = Math.max(
          1,
          Math.ceil(
            Buffer.byteLength(`${developerBlockText}\n${params.currentUserQuestion}`, 'utf8') / 4
          )
        );
      }
      totalInTok += attemptInTok;
      totalCachedTok += attemptCachedTok;
      totalCacheWriteTok += attemptCacheWriteTok;
      totalOutTok += attemptOutTok;
    };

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
        const maybeUsage = ev?.response?.usage;
        if (maybeUsage) {
          attemptInTok = Math.max(attemptInTok, maybeUsage.input_tokens ?? 0);
          attemptCachedTok = Math.max(
            attemptCachedTok,
            maybeUsage.input_tokens_details?.cached_tokens ?? 0
          );
          attemptCacheWriteTok = Math.max(
            attemptCacheWriteTok,
            maybeUsage.input_tokens_details?.cache_write_tokens ?? 0
          );
          attemptOutTok = Math.max(attemptOutTok, maybeUsage.output_tokens ?? 0);
        }

        if (ev.type === 'response.refusal.delta' || ev.type === 'response.refusal.done') {
          sawRefusal = true;
        } else if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
          const cleanPiece = stageStripper.pushDelta(ev.delta);
          if (!cleanPiece) continue;
          fullSpokenText += cleanPiece;
          pendingClause += cleanPiece;
          // Section A (#1 & #4): Flush complete sentences with matching homograph-clean wording
          if (shouldFlushDuplexSentenceChunk(pendingClause)) {
            const toSend = rewordCourtroomHomographs(pendingClause);
            pendingClause = '';
            emittedFinalText += toSend;
            chunksSentCount += 1;
            await params.onTextChunk(toSend);
          }
        } else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') {
          if (hasOpenAiModelRefusal(ev.response)) {
            sawRefusal = true;
          }
          if (ev.type === 'response.incomplete' || ev.response?.status === 'incomplete') {
            hitMaxTokens = true;
          }
        }
      }
      commitAttemptUsage();
    } catch (err) {
      sawUpstreamError = true;
      commitAttemptUsage();
      if (params.abortSignal.aborted) {
        await recordAccumulatedGptDuplexUsage();
        return {
          fullGeneratedText: stripAllStageDirections(
            emittedFinalText || rewordCourtroomHomographs(fullSpokenText)
          ),
        };
      }
      lastUpstreamErr = err;
      // Item 3: Retry ONLY if NOTHING has been sent to onTextChunk yet!
      if (retryAttempt === 0 && chunksSentCount === 0) {
        continue;
      }
      await recordAccumulatedGptDuplexUsage();
      throw new CaseProviderUnavailableError(
        'GPT',
        err instanceof Error ? err.message : 'OpenAI witness stream failed'
      );
    }

    const tailFlush = stageStripper.flushRemainder();
    if (tailFlush) {
      fullSpokenText += tailFlush;
      pendingClause += tailFlush;
    }

    // Review Point 2: Continue ONLY if stream hit max_output_tokens or stopped mid-sentence without closing punctuation!
    for (
      let attempt = 0;
      attempt < 2 &&
      !params.abortSignal.aborted &&
      !sawRefusal &&
      fullSpokenText.trim().length > 0 &&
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
                  '[SYSTEM CONTINUATION: Your previous spoken reply cut off mid-sentence before completion. Output ONLY the exact remaining words from the cut point so that unfinished sentence finishes naturally in character, with ZERO new sentences, ZERO repetition, and NO stage directions.]',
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
        // Review Point 2: Never lose the witness turn if continuation recovery fails!
        recoveryErrored = true;
        break;
      }
    }

    if (params.abortSignal.aborted) {
      await recordAccumulatedGptDuplexUsage();
      return {
        fullGeneratedText: stripAllStageDirections(
          emittedFinalText || rewordCourtroomHomographs(fullSpokenText)
        ),
      };
    }

    const cleanedCandidate = stripAllStageDirections(fullSpokenText).trim();
    const isPersistentlyIncomplete =
      !recoveryErrored && hitMaxTokens && !isStructurallyCompleteProse(cleanedCandidate);

    if (!sawRefusal && cleanedCandidate.length > 0 && !isPersistentlyIncomplete) {
      if (pendingClause.trim().length > 0) {
        const sentTail = rewordCourtroomHomographs(pendingClause);
        pendingClause = '';
        emittedFinalText += sentTail;
        chunksSentCount += 1;
        await params.onTextChunk(sentTail);
      }
      await recordAccumulatedGptDuplexUsage();
      return {
        fullGeneratedText: stripAllStageDirections(
          emittedFinalText || rewordCourtroomHomographs(cleanedCandidate)
        ).trim(),
      };
    }

    // Item 3: If anything has already been sent to onTextChunk, NEVER launch a second answer retry!
    if (chunksSentCount > 0) {
      break;
    }
  }

  await recordAccumulatedGptDuplexUsage();

  throw new CaseProviderUnavailableError(
    'GPT',
    lastUpstreamErr instanceof Error
      ? lastUpstreamErr.message
      : 'Witness stream returned empty, refused, or incomplete reply'
  );
}

/**
 * Multi-turn Character Text Interview / Examination Completion (`gpt-6.1-terra`, `reasoning: 'none'`).
 * - Accepts any punctuated normal stop immediately (Review Point 2, 1 call total).
 * - Preserves non-empty witness text if continuation recovery hits a network error (Review Point 2).
 * - Retries once on the same provider if the reply is empty, refused, or persistently incomplete,
 *   then throws recoverable `CaseProviderUnavailableError` (HTTP 503) so ZERO canned text is ever saved (B3).
 */
export async function generateCompleteGptCharacterTextReply(params: {
  caseId: string;
  characterId?: string;
  systemPrompt: string;
  history: ConversationTurnMessage[];
  currentUserQuestion: string;
  maxTokens?: number;
  operation?: string;
}): Promise<string> {
  await assertWithinDailySpendLimit();
  const apiKey = getRequiredDedicatedOpenAiKey();
  const model = SERVER_CONFIG.models.gptFastWitnessModel;
  const client = new OpenAI({ apiKey, timeout: 60_000, maxRetries: 0 });
  const cacheKey = buildSafeOpenAiPromptCacheKey(
    `trs:witness:${params.caseId}:${params.characterId || 'text'}`
  );
  const historyItems = params.history.slice(-160).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const startMs = Date.now();
  let inTok = 0;
  let cachedTok = 0;
  let cacheWriteTok = 0;
  let outTok = 0;
  let lastFailReason = 'Witness response was empty, refused, or incomplete';
  let sawUpstreamError = false;
  const developerPromptWithHomographs = `${params.systemPrompt}\n\n${COURTROOM_HOMOGRAPH_AVOIDANCE_RULE}`;

  try {
    for (let retryAttempt = 0; retryAttempt < 2; retryAttempt += 1) {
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
                  text: developerPromptWithHomographs,
                  prompt_cache_breakpoint: { mode: 'explicit' },
                },
              ],
            },
            ...historyItems,
            { role: 'user', content: params.currentUserQuestion },
          ],
        });
      } catch (err) {
        sawUpstreamError = true;
        lastFailReason = err instanceof Error ? err.message : 'OpenAI witness turn failed';
        if (retryAttempt === 0) continue;
        throw new CaseProviderUnavailableError('GPT', lastFailReason);
      }

      inTok += resp.usage?.input_tokens ?? 0;
      cachedTok += resp.usage?.input_tokens_details?.cached_tokens ?? 0;
      cacheWriteTok += resp.usage?.input_tokens_details?.cache_write_tokens ?? 0;
      outTok += resp.usage?.output_tokens ?? 0;

      const isRefusal = hasOpenAiModelRefusal(resp);
      let outText = stripAllStageDirections(resp.output_text || '');
      let hitMax = resp.status === 'incomplete';
      let recoveryErrored = false;

      if (isRefusal) {
        lastFailReason = 'Model refusal on witness turn';
        continue;
      }

      for (
        let contAttempt = 0;
        contAttempt < 2 &&
        outText.trim().length > 0 &&
        (hitMax || !isStructurallyCompleteProse(outText));
        contAttempt += 1
      ) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const cont = await (client.responses.create as any)({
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
                    text: developerPromptWithHomographs,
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
                  '[SYSTEM CONTINUATION: Your previous answer cut off mid-sentence. Output ONLY the remaining words to finish that unfinished sentence naturally in character, with ZERO new sentences and NO stage directions.]',
              },
            ],
          });
          inTok += cont.usage?.input_tokens ?? 0;
          cachedTok += cont.usage?.input_tokens_details?.cached_tokens ?? 0;
          cacheWriteTok += cont.usage?.input_tokens_details?.cache_write_tokens ?? 0;
          outTok += cont.usage?.output_tokens ?? 0;
          hitMax = cont.status === 'incomplete';
          if (hasOpenAiModelRefusal(cont)) break;
          const tail = stripAllStageDirections(cont.output_text || '');
          if (!tail) break;
          outText = mergeContinuationWithoutDuplication(outText, tail);
        } catch {
          recoveryErrored = true;
          break;
        }
      }

      const trimmed = rewordCourtroomHomographs(outText.trim());
      const persistentlyIncomplete =
        !recoveryErrored && hitMax && !isStructurallyCompleteProse(trimmed);

      if (trimmed.length > 0 && !persistentlyIncomplete) {
        return trimmed;
      }

      lastFailReason =
        trimmed.length === 0
          ? 'Empty witness reply'
          : 'Incomplete witness reply after continuation';
    }

    throw new CaseProviderUnavailableError('GPT', lastFailReason);
  } finally {
    if (inTok > 0 || outTok > 0 || sawUpstreamError) {
      await recordProviderUsage({
        caseId: params.caseId,
        provider: 'openai',
        operation:
          inTok <= 0 && outTok <= 0
            ? `${params.operation || 'persona_text_gpt_turn'}_failed`
            : params.operation || 'persona_text_gpt_turn',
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
    }
  }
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
    tier === 'FAST'
      ? SERVER_CONFIG.models.gptFastWitnessModel
      : SERVER_CONFIG.models.gptStrongModel;
  const reasoningEffort = tier === 'FAST' ? 'none' : 'low';
  const cacheKey = buildSafeOpenAiPromptCacheKey(
    params.cacheScope || `trs:text:${params.caseId || 'global'}:${params.operation}`
  );

  const client = new OpenAI({ apiKey, timeout: 90_000, maxRetries: 1 });
  const startMs = Date.now();
  const developerPromptWithHomographs = `${params.systemPrompt}\n\n${COURTROOM_HOMOGRAPH_AVOIDANCE_RULE}`;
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
              text: developerPromptWithHomographs,
              prompt_cache_breakpoint: { mode: 'explicit' },
            },
          ],
        },
        { role: 'user', content: params.userPrompt },
      ],
    });
  } catch (err) {
    await recordProviderUsage({
      caseId: params.caseId,
      provider: 'openai',
      operation: `${params.operation}_failed`,
      model,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startMs,
    }).catch(() => undefined);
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
    outText.length > 0 &&
    (hitMax || !isStructurallyCompleteProse(outText));
    attempt += 1
  ) {
    try {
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
                text: developerPromptWithHomographs,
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
    } catch {
      break;
    }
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

  return rewordCourtroomHomographs(outText);
}

/**
 * Stateless Non-Judge GPT Structured JSON Completion (`ARCHITECT` = `gpt-6.2-sol`, `FAST` = `gpt-6.1-terra`).
 * Records token usage immediately after the API call returns (B5 item 6) before checking truncation or parsing JSON.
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
  const cacheKey = buildSafeOpenAiPromptCacheKey(
    params.cacheScope ||
      `trs:json:${params.jobId || params.caseId || 'global'}:${isArchitect ? 'arch' : 'fast'}`
  );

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
      max_output_tokens: params.maxTokens || (isArchitect ? 22_000 : 1400),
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

  const rawJson = resp.output_text || '';
  const inTok = resp.usage?.input_tokens ?? 0;
  const cachedTok = resp.usage?.input_tokens_details?.cached_tokens ?? 0;
  const cacheWriteTok = resp.usage?.input_tokens_details?.cache_write_tokens ?? 0;
  const outTok = resp.usage?.output_tokens ?? 0;

  const costUsd = computeGptCachedCostUsd({
    model,
    inputTokens: inTok,
    cachedTokens: cachedTok,
    cacheWriteTokens: cacheWriteTok,
    outputTokens: outTok,
  });

  if (inTok > 0 || outTok > 0) {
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
  }

  if (resp.status === 'incomplete') {
    throw new LlmOutputTruncatedError(
      `GPT output truncated at max_output_tokens during ${params.operation} (${outTok} tokens).`
    );
  }

  return {
    parsed: extractJsonObject<T>(rawJson),
    costUsd,
  };
}

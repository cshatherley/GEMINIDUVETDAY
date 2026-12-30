/**
 * THE RECORD STANDS — Isolated Non-Judge Claude Reasoning Client
 *
 * SECURITY BOUNDARY (Section 4.A):
 * - Powers witness dialogue (Fish Live 3 Duplex + text fallback), Referee consultations,
 *   Opposing Counsel turns, and Umpire case compilation when `FISH_CLAUDE` engine is active.
 * - Physically separate from `server/domains/judge/anthropic-judge.ts`:
 *   ZERO shared Anthropic instance, ZERO shared conversation history, ZERO cross-imports!
 * - Each call receives ONLY the caller's authorized domain projection.
 */

import Anthropic from '@anthropic-ai/sdk';
import type { DuplexTextRules } from 'fish-audio';
import {
  COURTROOM_HOMOGRAPH_AVOIDANCE_RULE,
  isGenuineStageDirectionSpan,
  isStructurallyCompleteProse,
  mergeContinuationWithoutDuplication,
  rewordCourtroomHomographs,
  shouldFlushDuplexSentenceChunk,
  stripAllStageDirections,
} from '../../../src/shared/completion-utils.js';
import { SERVER_CONFIG, getDedicatedGameProviderKey } from '../../config.js';
import {
  CaseProviderUnavailableError,
  DailySpendLimitExceededError,
  assertWithinDailySpendLimit,
  recordProviderUsage,
} from '../../security/session-auth.js';

export interface ConversationTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

function requireDedicatedClaudeKey(): string {
  const apiKey = getDedicatedGameProviderKey('ANTHROPIC_API_KEY');
  if (!apiKey) {
    throw new CaseProviderUnavailableError(
      'CLAUDE',
      'Claude API credentials are unavailable for this case. Because cases stay permanently on the provider they started with, automatic fallback to GPT is disabled.'
    );
  }
  return apiKey;
}

function wrapClaudeError(err: unknown, abortSignal?: AbortSignal): never {
  if (
    err instanceof CaseProviderUnavailableError ||
    err instanceof DailySpendLimitExceededError ||
    err instanceof LlmOutputTruncatedError
  ) {
    throw err;
  }
  if (abortSignal?.aborted) {
    throw err instanceof Error ? err : new Error(String(err));
  }
  const msg = err instanceof Error ? err.message : String(err);
  throw new CaseProviderUnavailableError(
    'CLAUDE',
    `Claude thinking service request failed (${msg}). Automatic fallback to GPT is disabled to preserve case consistency.`
  );
}

function buildCachedSystemBlocks(
  systemText: string
): Array<{ type: 'text'; text: string; cache_control: { type: 'ephemeral' } }> {
  return [
    {
      type: 'text',
      text: systemText,
      cache_control: { type: 'ephemeral' },
    },
  ];
}

interface AnthropicUsageAccumulator {
  uncachedInputTokens: number;
  cacheReadInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
}

function addAnthropicUsage(acc: AnthropicUsageAccumulator, usage: unknown): void {
  if (!usage || typeof usage !== 'object') return;
  const u = usage as {
    input_tokens?: number | null;
    output_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  };
  acc.uncachedInputTokens += u.input_tokens ?? 0;
  acc.outputTokens += u.output_tokens ?? 0;
  acc.cacheReadInputTokens += u.cache_read_input_tokens ?? 0;
  acc.cacheWriteInputTokens += u.cache_creation_input_tokens ?? 0;
}

function finalizeAnthropicCost(
  acc: AnthropicUsageAccumulator,
  inRatePerM: number,
  outRatePerM: number
): {
  totalInputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  costUsd: number;
} {
  const totalInputTokens =
    acc.uncachedInputTokens + acc.cacheReadInputTokens + acc.cacheWriteInputTokens;
  const costUsd = Number(
    (
      (acc.uncachedInputTokens * inRatePerM +
        acc.cacheReadInputTokens * inRatePerM * 0.1 +
        acc.cacheWriteInputTokens * inRatePerM * 1.25 +
        acc.outputTokens * outRatePerM) /
      1_000_000
    ).toFixed(6)
  );
  return {
    totalInputTokens,
    cachedInputTokens: acc.cacheReadInputTokens,
    cacheWriteInputTokens: acc.cacheWriteInputTokens,
    outputTokens: acc.outputTokens,
    costUsd,
  };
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
    throw new Error('Claude did not return a valid JSON object.');
  }
}

/**
 * Removes physical stage directions enclosed in asterisks (`*...*`) from spoken and written output
 * while unwrapping `**bold**` and `*emphasis*` so words/figures are NEVER deleted.
 */
export function stripStageDirectionsForSpeech(text: string): string {
  return stripAllStageDirections(text).replace(/\n+/g, ' ').trim();
}

/**
 * Stateful streaming filter that strips genuine `*stage directions*` across arbitrary LLM token
 * delta boundaries while unwrapping `**bold**` and `*emphasis*` so words/timestamps are NEVER lost.
 */
export function createStreamingStageDirectionStripper(): {
  pushDelta: (delta: string) => string;
  flushRemainder: () => string;
} {
  let mode: 'NORMAL' | 'PENDING_OPEN_STAR' | 'SINGLE_SPAN' | 'BOLD_SPAN' | 'PENDING_CLOSE_BOLD' =
    'NORMAL';
  let bufferedInside = '';

  return {
    pushDelta(delta: string): string {
      let out = '';
      for (let i = 0; i < delta.length; i += 1) {
        const ch = delta[i]!;
        if (mode === 'NORMAL') {
          if (ch === '*') {
            mode = 'PENDING_OPEN_STAR';
          } else {
            out += ch;
          }
        } else if (mode === 'PENDING_OPEN_STAR') {
          if (ch === '*') {
            // '**' opens bold — emit words directly without dropping anything!
            mode = 'BOLD_SPAN';
          } else {
            mode = 'SINGLE_SPAN';
            bufferedInside = ch;
          }
        } else if (mode === 'BOLD_SPAN') {
          if (ch === '*') {
            mode = 'PENDING_CLOSE_BOLD';
          } else {
            out += ch;
          }
        } else if (mode === 'PENDING_CLOSE_BOLD') {
          if (ch === '*') {
            mode = 'NORMAL';
          } else {
            // Single '*' inside bold or end of triple-star: emit non-star char and resume
            out += ch;
            mode = 'NORMAL';
          }
        } else if (mode === 'SINGLE_SPAN') {
          if (ch === '*') {
            if (isGenuineStageDirectionSpan(bufferedInside)) {
              if (out.length > 0 && !/\s$/.test(out)) {
                out += ' ';
              }
            } else {
              out += bufferedInside;
            }
            bufferedInside = '';
            mode = 'NORMAL';
          } else {
            bufferedInside += ch;
            if (ch === '\n') {
              if (!isGenuineStageDirectionSpan(bufferedInside)) {
                out += bufferedInside;
              }
              bufferedInside = '';
              mode = 'NORMAL';
            } else if (bufferedInside.length > 300) {
              out += bufferedInside;
              bufferedInside = '';
              mode = 'NORMAL';
            }
          }
        }
      }
      return out.replace(/[ \t]{2,}/g, ' ');
    },
    flushRemainder(): string {
      let tail = '';
      if (mode === 'SINGLE_SPAN' && bufferedInside && !isGenuineStageDirectionSpan(bufferedInside)) {
        tail = bufferedInside;
      }
      mode = 'NORMAL';
      bufferedInside = '';
      return tail;
    },
  };
}

export function buildFishLive3SpokenFormattingDirective(rules?: DuplexTextRules | null): string {
  const lines = [
    'SPOKEN FULL-DUPLEX VOICE FORMATTING RULES (FISH LIVE 3):',
    '- Output ONLY the natural spoken words coming out of your mouth. NEVER write stage directions, asterisks (*...*), brackets, markdown, bullet lists, or speaker prefixes.',
    '- Aim for 2 to 5 complete spoken sentences during ordinary single-topic questioning, with full flexibility to answer multi-part questions completely and finish every sentence naturally.',
    '- VARY how you begin answers. NEVER begin consecutive answers with "Yeah", NEVER say "Yeah, no", and do NOT prepend repetitive filler acknowledgements ("Okay,", "Sure,", "Yeah,"). Start directly with your natural in-character answer.',
    `- ${COURTROOM_HOMOGRAPH_AVOIDANCE_RULE}`,
  ];
  if (rules?.numbers === 'written') {
    lines.push('- Write numbers in standard written form, preserving exact figures and timestamps.');
  } else if (rules?.numbers === 'spoken') {
    lines.push('- Spell numbers out clearly as spoken English words while preserving exact figures and timestamps (e.g. 08:12 is eight twelve or twelve minutes past eight, never eight minutes past eight).');
  }
  if (rules?.avoid?.length) {
    lines.push(
      `- Punctuation to avoid in spoken text: ${rules.avoid.join(', ')}. Use plain periods, commas, and question marks instead of colons, semicolons, or spaced dashes.`
    );
  } else {
    lines.push(
      '- Use plain periods, commas, and question marks; avoid colons, semicolons, and spaced dashes.'
    );
  }
  return lines.join('\n');
}

/**
 * Streams a role-scoped witness/client reply from `claude-haiku-5-5` (thinking disabled for ~450ms TTFT)
 * directly into Fish Live 3 `call.replyText(...)`, supporting instant `AbortSignal` cancellation on barge-in,
 * physical stage-direction stripping, full-sentence prosody flushing, homograph disambiguation, and automatic
 * non-duplicating sentence completion so replies NEVER cut off mid-sentence.
 */
export async function streamClaudeDuplexWitnessReply(params: {
  caseId: string;
  basePersonaInstructions: string;
  shownExhibitDigests?: string[];
  textRules?: DuplexTextRules;
  history: ConversationTurnMessage[];
  currentUserQuestion: string;
  abortSignal: AbortSignal;
  onTextChunk: (chunk: string) => Promise<void>;
}): Promise<{ fullGeneratedText: string }> {
  await assertWithinDailySpendLimit();
  const apiKey = requireDedicatedClaudeKey();

  const client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 0 });
  const systemText = [
    params.basePersonaInstructions,
    buildFishLive3SpokenFormattingDirective(params.textRules),
    ...(params.shownExhibitDigests && params.shownExhibitDigests.length > 0
      ? [
          `ADDITIONAL EXHIBITS PLACED ON THE WITNESS LECTERN:\n${params.shownExhibitDigests.join('\n\n')}`,
        ]
      : []),
  ].join('\n\n');
  const cachedSystem = buildCachedSystemBlocks(systemText);

  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
    ...params.history.slice(-160),
    { role: 'user', content: params.currentUserQuestion },
  ];

  const startMs = Date.now();
  const usageAcc: AnthropicUsageAccumulator = {
    uncachedInputTokens: 0,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    outputTokens: 0,
  };
  let lastFailReason = 'Claude witness stream returned empty, refused, or incomplete reply';
  let usageRecorded = false;
  let sawUpstreamError = false;

  const recordAccumulatedClaudeDuplexUsage = async (): Promise<void> => {
    if (usageRecorded) return;
    const summary = finalizeAnthropicCost(usageAcc, 1.0, 5.0);
    if (summary.totalInputTokens <= 0 && summary.outputTokens <= 0 && !sawUpstreamError) return;
    usageRecorded = true;
    await recordProviderUsage({
      caseId: params.caseId,
      provider: 'anthropic',
      operation:
        summary.totalInputTokens <= 0 && summary.outputTokens <= 0
          ? 'fish_live3_claude_witness_turn_failed'
          : 'fish_live3_claude_witness_turn',
      model: SERVER_CONFIG.models.claudeCharacterFastModel,
      inputTokens: summary.totalInputTokens,
      cachedInputTokens: summary.cachedInputTokens,
      cacheWriteInputTokens: summary.cacheWriteInputTokens,
      outputTokens: summary.outputTokens,
      estimatedCostUsd: summary.costUsd,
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

    let attemptUncachedIn = 0;
    let attemptCacheReadIn = 0;
    let attemptCacheWriteIn = 0;
    let attemptOut = 0;
    let attemptUsageCommitted = false;

    const commitAttemptUsage = () => {
      if (attemptUsageCommitted) return;
      attemptUsageCommitted = true;
      if (attemptOut === 0 && fullSpokenText.trim().length > 0) {
        attemptOut = Math.max(1, Math.ceil(Buffer.byteLength(fullSpokenText, 'utf8') / 4));
      }
      if (
        attemptUncachedIn === 0 &&
        attemptCacheReadIn === 0 &&
        attemptCacheWriteIn === 0 &&
        attemptOut > 0
      ) {
        attemptUncachedIn = Math.max(
          1,
          Math.ceil(Buffer.byteLength(`${systemText}\n${params.currentUserQuestion}`, 'utf8') / 4)
        );
      }
      usageAcc.uncachedInputTokens += attemptUncachedIn;
      usageAcc.cacheReadInputTokens += attemptCacheReadIn;
      usageAcc.cacheWriteInputTokens += attemptCacheWriteIn;
      usageAcc.outputTokens += attemptOut;
    };

    try {
      const stream = client.messages.stream(
        {
          model: SERVER_CONFIG.models.claudeCharacterFastModel,
          max_tokens: 1800,
          thinking: { type: 'disabled' },
          system: cachedSystem,
          messages,
        },
        { signal: params.abortSignal }
      );

      for await (const ev of stream) {
        if (params.abortSignal.aborted) break;
        if (ev.type === 'message_start') {
          const mu = ev.message?.usage as
            | {
                input_tokens?: number;
                cache_read_input_tokens?: number | null;
                cache_creation_input_tokens?: number | null;
                output_tokens?: number;
              }
            | undefined;
          if (mu) {
            attemptUncachedIn = Math.max(attemptUncachedIn, mu.input_tokens ?? 0);
            attemptCacheReadIn = Math.max(attemptCacheReadIn, mu.cache_read_input_tokens ?? 0);
            attemptCacheWriteIn = Math.max(
              attemptCacheWriteIn,
              mu.cache_creation_input_tokens ?? 0
            );
            attemptOut = Math.max(attemptOut, mu.output_tokens ?? 0);
          }
        } else if (ev.type === 'message_delta') {
          attemptOut = Math.max(attemptOut, ev.usage?.output_tokens ?? 0);
          const sr = ev.delta?.stop_reason as string | null | undefined;
          if (sr === 'max_tokens') hitMaxTokens = true;
          if (sr === 'refusal') sawRefusal = true;
        } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          const rawPiece = ev.delta.text;
          if (!rawPiece) continue;
          const cleanPiece = stageStripper.pushDelta(rawPiece);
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
        }
      }

      const flushedTail = stageStripper.flushRemainder();
      if (flushedTail) {
        fullSpokenText += flushedTail;
        pendingClause += flushedTail;
      }

      if (!params.abortSignal.aborted) {
        try {
          const finalMsg = await stream.finalMessage();
          const fu = finalMsg.usage as unknown as {
            input_tokens?: number;
            cache_read_input_tokens?: number | null;
            cache_creation_input_tokens?: number | null;
            output_tokens?: number;
          };
          attemptUncachedIn = Math.max(attemptUncachedIn, fu?.input_tokens ?? 0);
          attemptCacheReadIn = Math.max(attemptCacheReadIn, fu?.cache_read_input_tokens ?? 0);
          attemptCacheWriteIn = Math.max(
            attemptCacheWriteIn,
            fu?.cache_creation_input_tokens ?? 0
          );
          attemptOut = Math.max(attemptOut, fu?.output_tokens ?? 0);
          hitMaxTokens = finalMsg.stop_reason === 'max_tokens';
          sawRefusal = (finalMsg.stop_reason as string | null) === 'refusal';
        } catch {
          // ignore if aborted
        }
      }
      commitAttemptUsage();
    } catch (err) {
      sawUpstreamError = true;
      commitAttemptUsage();
      if (params.abortSignal.aborted) {
        await recordAccumulatedClaudeDuplexUsage();
        return {
          fullGeneratedText: stripAllStageDirections(
            emittedFinalText || rewordCourtroomHomographs(fullSpokenText)
          ),
        };
      }
      lastFailReason = err instanceof Error ? err.message : 'Claude witness stream error';
      // Item 3: Retry ONLY if NOTHING has been sent to onTextChunk yet!
      if (retryAttempt === 0 && chunksSentCount === 0) {
        continue;
      }
      await recordAccumulatedClaudeDuplexUsage();
      wrapClaudeError(err, params.abortSignal);
    }

    // Review Point 2: Continue ONLY on max_tokens or clearly unfinished text (never alter finished answers!)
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
        const tailResp = await client.messages.create(
          {
            model: SERVER_CONFIG.models.claudeCharacterFastModel,
            max_tokens: 450,
            thinking: { type: 'disabled' },
            system: cachedSystem,
            messages: [
              ...messages,
              { role: 'assistant', content: fullSpokenText.trimEnd() },
              {
                role: 'user',
                content:
                  '[SYSTEM CONTINUATION: Your previous spoken reply cut off mid-sentence before completion. Output ONLY the exact remaining characters/words from the cut point so the current unfinished sentence concludes naturally, with ZERO extra sentences, ZERO repetition, and NO stage directions.]',
              },
            ],
          },
          { signal: params.abortSignal }
        );
        addAnthropicUsage(usageAcc, tailResp.usage);
        hitMaxTokens = tailResp.stop_reason === 'max_tokens';
        if ((tailResp.stop_reason as string | null) === 'refusal') break;
        const tailBlock = tailResp.content.find((b) => b.type === 'text');
        const tailClean = stripStageDirectionsForSpeech(
          tailBlock && tailBlock.type === 'text' ? tailBlock.text : ''
        );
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
        // Never lose the witness turn if continuation recovery fails
        recoveryErrored = true;
        break;
      }
    }

    if (params.abortSignal.aborted) {
      await recordAccumulatedClaudeDuplexUsage();
      return {
        fullGeneratedText: stripAllStageDirections(
          emittedFinalText || rewordCourtroomHomographs(fullSpokenText)
        ),
      };
    }

    const cleanedCandidate = stripAllStageDirections(fullSpokenText).trim();
    const persistentlyIncomplete =
      !recoveryErrored && hitMaxTokens && !isStructurallyCompleteProse(cleanedCandidate);

    if (!sawRefusal && cleanedCandidate.length > 0 && !persistentlyIncomplete) {
      if (pendingClause.trim().length > 0) {
        const sentTail = rewordCourtroomHomographs(pendingClause);
        pendingClause = '';
        emittedFinalText += sentTail;
        chunksSentCount += 1;
        await params.onTextChunk(sentTail);
      }
      await recordAccumulatedClaudeDuplexUsage();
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

  await recordAccumulatedClaudeDuplexUsage();

  throw new CaseProviderUnavailableError('CLAUDE', lastFailReason);
}

/**
 * Multi-turn Character Text Interview / Examination Completion (`claude-haiku-5-5`).
 * Strips genuine `*stage directions*` (`#12`) while preserving bold/emphasis (`Review Point 1`),
 * never appends extra text to finished sentences (`Review Point 2`), preserves non-empty witness
 * replies when continuation hits a transient network error (`Review Point 2`), and retries once
 * on empty, refused, or persistently incomplete replies before throwing recoverable 503 (`B3`).
 */
export async function generateCompleteCharacterTextReply(params: {
  caseId: string;
  systemPrompt: string;
  history: ConversationTurnMessage[];
  currentUserQuestion: string;
  maxTokens?: number;
}): Promise<string> {
  await assertWithinDailySpendLimit();
  const apiKey = requireDedicatedClaudeKey();

  const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 0 });
  const startMs = Date.now();
  const cachedSystem = buildCachedSystemBlocks(
    `${params.systemPrompt}\n\n${COURTROOM_HOMOGRAPH_AVOIDANCE_RULE}`
  );
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
    ...params.history.slice(-160),
    { role: 'user', content: params.currentUserQuestion },
  ];
  const usageAcc: AnthropicUsageAccumulator = {
    uncachedInputTokens: 0,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    outputTokens: 0,
  };
  let lastFailReason = 'Claude witness response was empty, refused, or incomplete';
  let sawUpstreamError = false;

  try {
    for (let retryAttempt = 0; retryAttempt < 2; retryAttempt += 1) {
      let resp;
      try {
        resp = await client.messages.create({
          model: SERVER_CONFIG.models.claudeCharacterFastModel,
          max_tokens: params.maxTokens || 1800,
          thinking: { type: 'disabled' },
          system: cachedSystem,
          messages,
        });
      } catch (err) {
        sawUpstreamError = true;
        lastFailReason = err instanceof Error ? err.message : 'Claude witness turn failed';
        if (retryAttempt === 0) continue;
        wrapClaudeError(err);
      }

      addAnthropicUsage(usageAcc, resp.usage);
      const stopReasonStr = String(resp.stop_reason || '');
      if (stopReasonStr === 'refusal') {
        lastFailReason = 'Model refusal on witness turn';
        continue;
      }

      const textBlock = resp.content.find((b) => b.type === 'text');
      let outText = stripAllStageDirections(
        textBlock && textBlock.type === 'text' ? textBlock.text : ''
      );
      let hitMax = stopReasonStr === 'max_tokens';
      let recoveryErrored = false;

      for (
        let contAttempt = 0;
        contAttempt < 2 &&
        outText.trim().length > 0 &&
        (hitMax || !isStructurallyCompleteProse(outText));
        contAttempt += 1
      ) {
        try {
          const cont = await client.messages.create({
            model: SERVER_CONFIG.models.claudeCharacterFastModel,
            max_tokens: 600,
            thinking: { type: 'disabled' },
            system: cachedSystem,
            messages: [
              ...messages,
              { role: 'assistant', content: outText },
              {
                role: 'user',
                content:
                  '[SYSTEM CONTINUATION: Your previous answer cut off mid-sentence before completion. Output ONLY the exact remaining words from the cut point so the unfinished sentence finishes naturally in character, with ZERO extra sentences, ZERO repetition, and NO stage directions.]',
              },
            ],
          });
          addAnthropicUsage(usageAcc, cont.usage);
          const contStop = String(cont.stop_reason || '');
          hitMax = contStop === 'max_tokens';
          if (contStop === 'refusal') break;
          const contBlock = cont.content.find((b) => b.type === 'text');
          const tail = stripAllStageDirections(
            contBlock && contBlock.type === 'text' ? contBlock.text : ''
          );
          if (!tail) break;
          outText = mergeContinuationWithoutDuplication(outText, tail);
        } catch {
          // Review Point 2: If recovery fails on a non-empty witness turn, don't lose the turn!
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

    throw new CaseProviderUnavailableError('CLAUDE', lastFailReason);
  } finally {
    const summary = finalizeAnthropicCost(usageAcc, 1.0, 5.0);
    if (summary.totalInputTokens > 0 || summary.outputTokens > 0 || sawUpstreamError) {
      await recordProviderUsage({
        caseId: params.caseId,
        provider: 'anthropic',
        operation:
          summary.totalInputTokens <= 0 && summary.outputTokens <= 0
            ? 'persona_text_fallback_turn_failed'
            : 'persona_text_fallback_turn',
        model: SERVER_CONFIG.models.claudeCharacterFastModel,
        inputTokens: summary.totalInputTokens,
        cachedInputTokens: summary.cachedInputTokens,
        cacheWriteInputTokens: summary.cacheWriteInputTokens,
        outputTokens: summary.outputTokens,
        estimatedCostUsd: summary.costUsd,
        latencyMs: Date.now() - startMs,
      });
    }
  }
}

/**
 * Stateless Non-Judge Claude Text Completion (`claude-haiku-5-5` fast advocacy / referee turns).
 */
export async function callClaudeNonJudgeText(params: {
  caseId?: string;
  operation: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  allowIncompleteFragment?: boolean;
}): Promise<string> {
  await assertWithinDailySpendLimit();
  const apiKey = requireDedicatedClaudeKey();

  const client = new Anthropic({ apiKey, timeout: 65_000, maxRetries: 1 });
  const startMs = Date.now();
  const cachedSystem = buildCachedSystemBlocks(
    `${params.systemPrompt}\n\n${COURTROOM_HOMOGRAPH_AVOIDANCE_RULE}`
  );
  const usageAcc: AnthropicUsageAccumulator = {
    uncachedInputTokens: 0,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    outputTokens: 0,
  };

  let resp;
  try {
    resp = await client.messages.create({
      model: SERVER_CONFIG.models.claudeCharacterFastModel,
      max_tokens: params.maxTokens || 2400,
      thinking: { type: 'disabled' },
      system: cachedSystem,
      messages: [{ role: 'user', content: params.userPrompt }],
    });
  } catch (err) {
    await recordProviderUsage({
      caseId: params.caseId,
      provider: 'anthropic',
      operation: `${params.operation}_failed`,
      model: SERVER_CONFIG.models.claudeCharacterFastModel,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startMs,
    }).catch(() => undefined);
    wrapClaudeError(err);
  }

  const textBlock = resp.content.find((b) => b.type === 'text');
  let outText = stripAllStageDirections(
    textBlock && textBlock.type === 'text' ? textBlock.text : ''
  );
  addAnthropicUsage(usageAcc, resp.usage);
  let hitMax = resp.stop_reason === 'max_tokens';
  let recoveryErrored = false;

  for (
    let attempt = 0;
    attempt < 2 &&
    !params.allowIncompleteFragment &&
    outText.length > 0 &&
    (hitMax || !isStructurallyCompleteProse(outText));
    attempt += 1
  ) {
    try {
      const cont = await client.messages.create({
        model: SERVER_CONFIG.models.claudeCharacterFastModel,
        max_tokens: 1000,
        thinking: { type: 'disabled' },
        system: cachedSystem,
        messages: [
          { role: 'user', content: params.userPrompt },
          { role: 'assistant', content: outText },
          {
            role: 'user',
            content:
              '[SYSTEM CONTINUATION: Your speech or response cut off mid-word or mid-sentence. Output ONLY the remaining characters/words starting from the exact cut point to conclude naturally, with ZERO repetition of prior paragraphs and NO stage directions.]',
          },
        ],
      });
      addAnthropicUsage(usageAcc, cont.usage);
      hitMax = cont.stop_reason === 'max_tokens';
      const contBlock = cont.content.find((b) => b.type === 'text');
      const tail = stripAllStageDirections(
        contBlock && contBlock.type === 'text' ? contBlock.text : ''
      );
      if (!tail) break;
      outText = mergeContinuationWithoutDuplication(outText, tail);
    } catch {
      recoveryErrored = true;
      break;
    }
  }

  const summary = finalizeAnthropicCost(usageAcc, 1.0, 5.0);
  await recordProviderUsage({
    caseId: params.caseId,
    provider: 'anthropic',
    operation: params.operation,
    model: SERVER_CONFIG.models.claudeCharacterFastModel,
    inputTokens: summary.totalInputTokens,
    cachedInputTokens: summary.cachedInputTokens,
    cacheWriteInputTokens: summary.cacheWriteInputTokens,
    outputTokens: summary.outputTokens,
    estimatedCostUsd: summary.costUsd,
    latencyMs: Date.now() - startMs,
  });

  if (
    !params.allowIncompleteFragment &&
    !recoveryErrored &&
    !isStructurallyCompleteProse(outText)
  ) {
    throw new LlmOutputTruncatedError(
      `Incomplete text generation for ${params.operation} after continuation recovery.`
    );
  }

  return rewordCourtroomHomographs(outText);
}

export class LlmOutputTruncatedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmOutputTruncatedError';
  }
}

/**
 * Stateless Non-Judge Claude Structured JSON Completion:
 * - Uses `claude-haiku-5-5` (`thinking: disabled`) for low-latency Referee/Opposing KC turns.
 * - Uses `claude-sonnet-5-6` (`output_config: { effort: 'low' }` + streaming 22k token budget)
 *   for rich Umpire case compilation stages.
 * - Enforces native grammar-constrained `output_config.format = { type: 'json_schema', schema }`
 *   whenever `jsonSchema` is provided, and checks `stop_reason` explicitly so truncated output
 *   is caught cleanly for bounded stage-local recovery rather than failing inside JSON.parse.
 */
export async function callClaudeNonJudgeJson<T>(params: {
  caseId?: string;
  jobId?: string;
  operation: string;
  tier: 'FAST' | 'ARCHITECT';
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  jsonSchema?: Record<string, unknown>;
}): Promise<{ parsed: T; costUsd: number }> {
  await assertWithinDailySpendLimit();
  const apiKey = requireDedicatedClaudeKey();

  const isArchitect = params.tier === 'ARCHITECT';
  const model = isArchitect
    ? SERVER_CONFIG.models.claudeUmpireArchitectModel
    : SERVER_CONFIG.models.claudeCharacterFastModel;

  const client = new Anthropic({ apiKey, timeout: 180_000, maxRetries: 2 });
  const startMs = Date.now();
  const sysText = `${params.systemPrompt}\n\nCRITICAL: Return ONLY a valid raw JSON object matching the requested schema. Do not wrap in markdown fences or commentary.`;
  const cachedSystem = buildCachedSystemBlocks(sysText);
  const usageAcc: AnthropicUsageAccumulator = {
    uncachedInputTokens: 0,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    outputTokens: 0,
  };

  let resp;
  try {
    resp = isArchitect
      ? await client.messages
          .stream({
            model,
            max_tokens: params.maxTokens || 22_000,
            output_config: {
              effort: 'low',
              ...(params.jsonSchema
                ? {
                    format: {
                      type: 'json_schema' as const,
                      schema: params.jsonSchema,
                    },
                  }
                : {}),
            },
            system: cachedSystem,
            messages: [{ role: 'user', content: params.userPrompt }],
          })
          .finalMessage()
      : await client.messages.create({
          model,
          max_tokens: params.maxTokens || 4_000,
          thinking: { type: 'disabled' },
          ...(params.jsonSchema
            ? {
                output_config: {
                  format: {
                    type: 'json_schema' as const,
                    schema: params.jsonSchema,
                  },
                },
              }
            : {}),
          system: cachedSystem,
          messages: [{ role: 'user', content: params.userPrompt }],
        });
  } catch (err) {
    wrapClaudeError(err);
  }

  const textBlock = resp.content.find((b) => b.type === 'text');
  const rawText = textBlock && textBlock.type === 'text' ? textBlock.text : '';

  addAnthropicUsage(usageAcc, resp.usage);
  const inRate = isArchitect ? 3.0 : 1.0;
  const outRate = isArchitect ? 15.0 : 5.0;
  const summary = finalizeAnthropicCost(usageAcc, inRate, outRate);

  await recordProviderUsage({
    caseId: params.caseId,
    jobId: params.jobId,
    provider: 'anthropic',
    operation: params.operation,
    model,
    inputTokens: summary.totalInputTokens,
    cachedInputTokens: summary.cachedInputTokens,
    cacheWriteInputTokens: summary.cacheWriteInputTokens,
    outputTokens: summary.outputTokens,
    estimatedCostUsd: summary.costUsd,
    latencyMs: Date.now() - startMs,
  });

  if (
    resp.stop_reason === 'max_tokens' ||
    resp.stop_reason === 'model_context_window_exceeded' ||
    resp.stop_reason === 'schema_enforcement_failed'
  ) {
    throw new LlmOutputTruncatedError(
      `Claude response ended with stop_reason="${resp.stop_reason}" after ${summary.outputTokens} output tokens during ${params.operation}.`
    );
  }

  if (!rawText.trim()) {
    const blockTypes = resp.content.map((b) => b.type).join(',') || 'none';
    throw new Error(
      `Claude returned no text content during ${params.operation} (stop_reason="${resp.stop_reason}", blocks=[${blockTypes}], outputTokens=${summary.outputTokens}).`
    );
  }

  return { parsed: extractJsonObject<T>(rawText), costUsd: summary.costUsd };
}

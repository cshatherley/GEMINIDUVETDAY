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
  isGenuineStageDirectionSpan,
  isStructurallyCompleteProse,
  mergeContinuationWithoutDuplication,
  stripAllStageDirections,
} from '../../../src/shared/completion-utils.js';
import { SERVER_CONFIG, getProviderKey } from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';

export interface ConversationTurnMessage {
  role: 'user' | 'assistant';
  content: string;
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

export function buildFishLive3SpokenFormattingDirective(rules?: DuplexTextRules): string {
  const lines = [
    'SPOKEN FULL-DUPLEX VOICE FORMATTING RULES (FISH LIVE 3):',
    '- Output ONLY the natural spoken words coming out of your mouth. NEVER write stage directions, asterisks (*...*), brackets, markdown, bullet lists, or speaker prefixes.',
    '- Aim for 2 to 5 spoken sentences during ordinary single-topic questioning, with full flexibility to answer multi-part questions completely and finish every sentence naturally.',
    '- VARY how you begin answers. NEVER begin consecutive answers with "Yeah", NEVER say "Yeah, no", and do NOT prepend repetitive filler acknowledgements ("Okay,", "Sure,", "Yeah,"). Start directly with your natural in-character answer.',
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
 * physical stage-direction stripping, and automatic non-duplicating sentence completion so replies NEVER cut off mid-sentence.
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
  const apiKey = getProviderKey('ANTHROPIC_API_KEY');
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured for Fish Live 3 + Claude mode.');
  }

  const client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 });
  const systemBlocks = [
    params.basePersonaInstructions,
    buildFishLive3SpokenFormattingDirective(params.textRules),
    ...(params.shownExhibitDigests && params.shownExhibitDigests.length > 0
      ? [
          `ADDITIONAL EXHIBITS PLACED ON THE WITNESS LECTERN:\n${params.shownExhibitDigests.join('\n\n')}`,
        ]
      : []),
  ].join('\n\n');

  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
    ...params.history.slice(-160),
    { role: 'user', content: params.currentUserQuestion },
  ];

  const startMs = Date.now();
  const stageStripper = createStreamingStageDirectionStripper();
  let fullSpokenText = '';
  let pendingClause = '';

  const stream = client.messages.stream(
    {
      model: SERVER_CONFIG.models.claudeCharacterFastModel,
      max_tokens: 1800,
      thinking: { type: 'disabled' },
      system: systemBlocks,
      messages,
    },
    { signal: params.abortSignal }
  );

  for await (const ev of stream) {
    if (params.abortSignal.aborted) break;
    if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
      const rawPiece = ev.delta.text;
      if (!rawPiece) continue;
      const cleanPiece = stageStripper.pushDelta(rawPiece);
      if (!cleanPiece) continue;

      fullSpokenText += cleanPiece;
      pendingClause += cleanPiece;

      // Flush on natural word/clause boundaries (<= 900 bytes, well inside Fish 4096-byte limit)
      if (
        pendingClause.length >= 24 &&
        (/[\s.,?!]$/.test(pendingClause) || Buffer.byteLength(pendingClause, 'utf8') >= 600)
      ) {
        const toSend = pendingClause;
        pendingClause = '';
        await params.onTextChunk(toSend);
      }
    }
  }

  const flushedTail = stageStripper.flushRemainder();
  if (flushedTail) {
    fullSpokenText += flushedTail;
    pendingClause += flushedTail;
  }

  let totalInTok = 0;
  let totalOutTok = 0;
  let hitMaxTokens = false;

  if (!params.abortSignal.aborted) {
    try {
      const finalMsg = await stream.finalMessage();
      totalInTok += finalMsg.usage?.input_tokens ?? 0;
      totalOutTok += finalMsg.usage?.output_tokens ?? 0;
      hitMaxTokens = finalMsg.stop_reason === 'max_tokens';
    } catch {
      // ignore if aborted
    }
  }

  // Review Point 2: Continue ONLY on max_tokens or clearly unfinished text (never alter finished answers!)
  for (
    let attempt = 0;
    attempt < 2 &&
    !params.abortSignal.aborted &&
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
          system: systemBlocks,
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
      totalInTok += tailResp.usage?.input_tokens ?? 0;
      totalOutTok += tailResp.usage?.output_tokens ?? 0;
      hitMaxTokens = tailResp.stop_reason === 'max_tokens';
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
      break;
    }
  }

  if (!params.abortSignal.aborted && pendingClause.trim().length > 0) {
    await params.onTextChunk(pendingClause);
    pendingClause = '';
  }

  if (totalInTok > 0 || totalOutTok > 0) {
    void recordProviderUsage({
      caseId: params.caseId,
      provider: 'anthropic',
      operation: 'fish_live3_claude_witness_turn',
      model: SERVER_CONFIG.models.claudeCharacterFastModel,
      inputTokens: totalInTok,
      outputTokens: totalOutTok,
      estimatedCostUsd: Number(((totalInTok * 1.0 + totalOutTok * 5.0) / 1_000_000).toFixed(6)),
      latencyMs: Date.now() - startMs,
    }).catch(() => undefined);
  }

  return { fullGeneratedText: stripAllStageDirections(fullSpokenText) };
}

/**
 * Multi-turn Character Text Interview / Examination Completion (`claude-haiku-5-5`).
 * Strips genuine `*stage directions*` (`#12`) while preserving bold/emphasis (`Review Point 1`),
 * never appends extra text to finished sentences (`Review Point 2`), and never loses the witness
 * turn if continuation recovery fails (`Review Point 2`).
 */
export async function generateCompleteCharacterTextReply(params: {
  caseId: string;
  systemPrompt: string;
  history: ConversationTurnMessage[];
  currentUserQuestion: string;
  maxTokens?: number;
}): Promise<string> {
  const apiKey = getProviderKey('ANTHROPIC_API_KEY');
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured.');
  }

  const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });
  const startMs = Date.now();
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
    ...params.history.slice(-160),
    { role: 'user', content: params.currentUserQuestion },
  ];

  const resp = await client.messages.create({
    model: SERVER_CONFIG.models.claudeCharacterFastModel,
    max_tokens: params.maxTokens || 1800,
    thinking: { type: 'disabled' },
    system: params.systemPrompt,
    messages,
  });

  const textBlock = resp.content.find((b) => b.type === 'text');
  let outText = stripAllStageDirections(
    textBlock && textBlock.type === 'text' ? textBlock.text : ''
  );
  let inTok = resp.usage?.input_tokens ?? 0;
  let outTok = resp.usage?.output_tokens ?? 0;
  let hitMax = resp.stop_reason === 'max_tokens';

  for (
    let attempt = 0;
    attempt < 2 &&
    outText.length > 0 &&
    (hitMax || !isStructurallyCompleteProse(outText));
    attempt += 1
  ) {
    try {
      const cont = await client.messages.create({
        model: SERVER_CONFIG.models.claudeCharacterFastModel,
        max_tokens: 600,
        thinking: { type: 'disabled' },
        system: params.systemPrompt,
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
      inTok += cont.usage?.input_tokens ?? 0;
      outTok += cont.usage?.output_tokens ?? 0;
      hitMax = cont.stop_reason === 'max_tokens';
      const contBlock = cont.content.find((b) => b.type === 'text');
      const tail = stripAllStageDirections(
        contBlock && contBlock.type === 'text' ? contBlock.text : ''
      );
      if (!tail) break;
      outText = mergeContinuationWithoutDuplication(outText, tail);
    } catch {
      // Review Point 2: If recovery fails, don't lose the witness turn!
      break;
    }
  }

  await recordProviderUsage({
    caseId: params.caseId,
    provider: 'anthropic',
    operation: 'persona_text_fallback_turn',
    model: SERVER_CONFIG.models.claudeCharacterFastModel,
    inputTokens: inTok,
    outputTokens: outTok,
    estimatedCostUsd: Number(((inTok * 1.0 + outTok * 5.0) / 1_000_000).toFixed(6)),
    latencyMs: Date.now() - startMs,
  });

  if (!outText.trim()) {
    throw new LlmOutputTruncatedError('Character response was empty.');
  }

  return outText;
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
  const apiKey = getProviderKey('ANTHROPIC_API_KEY');
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured.');
  }

  const client = new Anthropic({ apiKey, timeout: 65_000, maxRetries: 1 });
  const startMs = Date.now();
  const resp = await client.messages.create({
    model: SERVER_CONFIG.models.claudeCharacterFastModel,
    max_tokens: params.maxTokens || 2400,
    thinking: { type: 'disabled' },
    system: params.systemPrompt,
    messages: [{ role: 'user', content: params.userPrompt }],
  });

  const textBlock = resp.content.find((b) => b.type === 'text');
  let outText = stripAllStageDirections(
    textBlock && textBlock.type === 'text' ? textBlock.text : ''
  );
  let inTok = resp.usage?.input_tokens ?? 0;
  let outTok = resp.usage?.output_tokens ?? 0;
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
        system: params.systemPrompt,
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
      inTok += cont.usage?.input_tokens ?? 0;
      outTok += cont.usage?.output_tokens ?? 0;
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

  await recordProviderUsage({
    caseId: params.caseId,
    provider: 'anthropic',
    operation: params.operation,
    model: SERVER_CONFIG.models.claudeCharacterFastModel,
    inputTokens: inTok,
    outputTokens: outTok,
    estimatedCostUsd: Number(((inTok * 1.0 + outTok * 5.0) / 1_000_000).toFixed(6)),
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

  return outText;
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
  const apiKey = getProviderKey('ANTHROPIC_API_KEY');
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured.');
  }

  const isArchitect = params.tier === 'ARCHITECT';
  const model = isArchitect
    ? SERVER_CONFIG.models.claudeUmpireArchitectModel
    : SERVER_CONFIG.models.claudeCharacterFastModel;

  const client = new Anthropic({ apiKey, timeout: 180_000, maxRetries: 2 });
  const startMs = Date.now();
  const sysText = `${params.systemPrompt}\n\nCRITICAL: Return ONLY a valid raw JSON object matching the requested schema. Do not wrap in markdown fences or commentary.`;

  const resp = isArchitect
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
          system: sysText,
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
        system: sysText,
        messages: [{ role: 'user', content: params.userPrompt }],
      });

  const textBlock = resp.content.find((b) => b.type === 'text');
  const rawText = textBlock && textBlock.type === 'text' ? textBlock.text : '{}';

  const inTok = resp.usage?.input_tokens ?? 0;
  const outTok = resp.usage?.output_tokens ?? 0;
  const inRate = isArchitect ? 3.0 : 1.0;
  const outRate = isArchitect ? 15.0 : 5.0;
  const costUsd = Number(((inTok * inRate + outTok * outRate) / 1_000_000).toFixed(5));

  await recordProviderUsage({
    caseId: params.caseId,
    jobId: params.jobId,
    provider: 'anthropic',
    operation: params.operation,
    model,
    inputTokens: inTok,
    outputTokens: outTok,
    estimatedCostUsd: costUsd,
    latencyMs: Date.now() - startMs,
  });

  if (
    resp.stop_reason === 'max_tokens' ||
    resp.stop_reason === 'model_context_window_exceeded' ||
    resp.stop_reason === 'schema_enforcement_failed'
  ) {
    throw new LlmOutputTruncatedError(
      `Claude response ended with stop_reason="${resp.stop_reason}" after ${outTok} output tokens during ${params.operation}.`
    );
  }

  return { parsed: extractJsonObject<T>(rawText), costUsd };
}

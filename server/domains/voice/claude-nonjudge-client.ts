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

export function buildFishLive3SpokenFormattingDirective(rules?: DuplexTextRules): string {
  const lines = [
    'SPOKEN FULL-DUPLEX VOICE FORMATTING RULES (FISH LIVE 3):',
    '- Output ONLY the natural spoken words coming out of your mouth. Never write stage directions, asterisks, brackets, markdown, bullet lists, or speaker prefixes.',
    '- Keep courtroom and interview answers natural, human, and concise (typically 1 to 4 spoken sentences unless Counsel asks you to walk through a document in detail).',
  ];
  if (rules?.ack_in_t === false) {
    lines.push(
      '- Do NOT begin replies with filler acknowledgements such as "Okay,", "Sure,", "Right,", or "Well," — the Fish Live 3 voice layer adds natural breath and conversational acknowledgements automatically.'
    );
  }
  if (rules?.numbers === 'written') {
    lines.push('- Write numbers in standard written form.');
  } else if (rules?.numbers === 'spoken') {
    lines.push('- Spell numbers out as spoken English words.');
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
 * directly into Fish Live 3 `call.replyText(...)`, supporting instant `AbortSignal` cancellation on barge-in.
 */
export async function streamClaudeDuplexWitnessReply(params: {
  caseId: string;
  basePersonaInstructions: string;
  shownExhibitDigests: string[];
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

  const client = new Anthropic({ apiKey, timeout: 35_000, maxRetries: 1 });
  const systemBlocks = [
    params.basePersonaInstructions,
    buildFishLive3SpokenFormattingDirective(params.textRules),
    ...(params.shownExhibitDigests.length > 0
      ? [
          `EXHIBITS CURRENTLY PLACED ON THE WITNESS LECTERN BEFORE YOU:\n${params.shownExhibitDigests.join('\n\n')}`,
        ]
      : []),
  ].join('\n\n');

  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
    ...params.history.slice(-14),
    { role: 'user', content: params.currentUserQuestion },
  ];

  const startMs = Date.now();
  let fullGeneratedText = '';
  let pendingClause = '';

  const stream = client.messages.stream(
    {
      model: SERVER_CONFIG.models.claudeCharacterFastModel,
      max_tokens: 280,
      thinking: { type: 'disabled' },
      system: systemBlocks,
      messages,
    },
    { signal: params.abortSignal }
  );

  for await (const ev of stream) {
    if (params.abortSignal.aborted) break;
    if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
      const piece = ev.delta.text;
      if (!piece) continue;
      fullGeneratedText += piece;
      pendingClause += piece;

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

  if (!params.abortSignal.aborted && pendingClause.length > 0) {
    await params.onTextChunk(pendingClause);
    pendingClause = '';
  }

  // Record Anthropic token usage asynchronously without blocking audio completion
  void stream
    .finalMessage()
    .then((finalMsg) => {
      const inTok = finalMsg.usage?.input_tokens ?? 0;
      const outTok = finalMsg.usage?.output_tokens ?? 0;
      return recordProviderUsage({
        caseId: params.caseId,
        provider: 'anthropic',
        operation: 'fish_live3_claude_witness_turn',
        model: SERVER_CONFIG.models.claudeCharacterFastModel,
        inputTokens: inTok,
        outputTokens: outTok,
        estimatedCostUsd: Number(((inTok * 1.0 + outTok * 5.0) / 1_000_000).toFixed(6)),
        latencyMs: Date.now() - startMs,
      });
    })
    .catch(() => undefined);

  return { fullGeneratedText };
}

/**
 * Stateless Non-Judge Claude Text Completion (`claude-haiku-5-5` fast character/advocacy turns).
 */
export async function callClaudeNonJudgeText(params: {
  caseId?: string;
  operation: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
}): Promise<string> {
  const apiKey = getProviderKey('ANTHROPIC_API_KEY');
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured.');
  }

  const client = new Anthropic({ apiKey, timeout: 55_000, maxRetries: 1 });
  const startMs = Date.now();
  const resp = await client.messages.create({
    model: SERVER_CONFIG.models.claudeCharacterFastModel,
    max_tokens: params.maxTokens || 550,
    thinking: { type: 'disabled' },
    system: params.systemPrompt,
    messages: [{ role: 'user', content: params.userPrompt }],
  });

  const textBlock = resp.content.find((b) => b.type === 'text');
  const outText = (textBlock && textBlock.type === 'text' ? textBlock.text : '').trim();
  const inTok = resp.usage?.input_tokens ?? 0;
  const outTok = resp.usage?.output_tokens ?? 0;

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

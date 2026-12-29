/**
 * THE RECORD STANDS — Blind OpenAI GPT-6 Judge Service (Security Domain 6B)
 *
 * STRICT ROLE & DOMAIN ISOLATION:
 * 1. Uses a dedicated `OpenAI` client instance (`gpt-6.2-sol`) exclusively for judicial deliberation.
 * 2. ZERO imports of `truth-vault`, `umpire`, `notebook`, `referee`, or `gpt-nonjudge-client`.
 * 3. Accepts ONLY `JudgeSessionInput` (the closed projection of formally admitted court records).
 * 4. If OpenAI is unavailable or fails on a GPT-pinned case, pauses safely with
 *    `JudgeServiceUnavailableError` — NEVER switches to Claude or falls back to the Umpire.
 * 5. Uses official GPT-6 explicit prompt caching (`prompt_cache_breakpoint: { mode: 'explicit' }`
 *    inside `developer` / `user` `input_text` blocks + Judge-only `prompt_cache_key` + `ttl: '30m'`).
 * 6. Validates every cited Exhibit ID and Testimony ID against the admitted allowlist
 *    before committing an immutable `VerdictLockedPublic` record.
 */

import crypto from 'node:crypto';
import OpenAI from 'openai';
import {
  isStructurallyCompleteProse,
  mergeContinuationWithoutDuplication,
  unwrapJudgmentMarkdownPreservingAllWords,
} from '../../../src/shared/completion-utils.js';
import { SERVER_CONFIG, getDedicatedGameProviderKey } from '../../config.js';
import {
  assertWithinDailySpendLimit,
  recordProviderUsage,
} from '../../security/session-auth.js';
import type { JudgeSessionInput } from '../projections/case-projections.js';
import type { VerdictLockedPublic } from '../../../src/shared/types.js';
import {
  JudgeRawDecisionSchema,
  JudgeServiceUnavailableError,
  buildAnthropicJudgePromptMessages,
  type JudgeRawDecision,
} from './anthropic-judge.js';

export const buildGptJudgePromptMessages = buildAnthropicJudgePromptMessages;

export interface GptJudgeOutboundPayloadAuditRecord {
  auditId: string;
  timestamp: string;
  provider: 'openai';
  model: string;
  inputRecordHash: string;
  systemPrompt: string;
  userPayloadJson: string;
}

const gptJudgeOutboundAuditLog: GptJudgeOutboundPayloadAuditRecord[] = [];

export function getGptJudgeOutboundAuditLog(): readonly GptJudgeOutboundPayloadAuditRecord[] {
  return gptJudgeOutboundAuditLog;
}

export function clearGptJudgeOutboundAuditLog(): void {
  gptJudgeOutboundAuditLog.length = 0;
}

const JUDGE_RAW_DECISION_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'verdict',
    'burdenAndStandardApplied',
    'headlineSummary',
    'acceptedFacts',
    'unresolvedOrRejectedPoints',
    'evidentiaryWeightAnalysis',
    'reasonsForOutcome',
    'fullWrittenJudgment',
  ],
  properties: {
    verdict: { type: 'string', enum: ['GUILTY', 'NOT_GUILTY'] },
    burdenAndStandardApplied: { type: 'string' },
    headlineSummary: { type: 'string' },
    acceptedFacts: { type: 'array', items: { type: 'string' } },
    unresolvedOrRejectedPoints: { type: 'array', items: { type: 'string' } },
    evidentiaryWeightAnalysis: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['itemType', 'itemId', 'significance'],
        properties: {
          itemType: { type: 'string', enum: ['EXHIBIT', 'TESTIMONY'] },
          itemId: { type: 'string' },
          significance: { type: 'string' },
        },
      },
    },
    reasonsForOutcome: { type: 'array', items: { type: 'string' } },
    fullWrittenJudgment: { type: 'string' },
  },
};

function computeJudgeGptCostUsd(params: {
  model: string;
  inputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}): number {
  const isAstra = params.model.includes('6.3-astra') || params.model.includes('6.2-astra');
  const inPerM = isAstra ? 8.0 : 2.0; // gpt-6.2-sol = $2.00 / MTok
  const outPerM = isAstra ? 40.0 : 10.0; // gpt-6.2-sol = $10.00 / MTok
  const cached = Math.max(0, Math.min(params.inputTokens, params.cachedTokens));
  const rem = Math.max(0, params.inputTokens - cached);
  const cacheWrite = Math.max(0, Math.min(rem, params.cacheWriteTokens));
  const uncached = Math.max(0, rem - cacheWrite);

  const inCost = uncached * inPerM + cacheWrite * inPerM * 1.25 + cached * inPerM * 0.05;
  const outCost = Math.max(0, params.outputTokens) * outPerM;
  return Number(((inCost + outCost) / 1_000_000).toFixed(6));
}

function validateGptJudgeCitations(
  decision: JudgeRawDecision,
  judgeInput: JudgeSessionInput
): { valid: boolean; invalidIds: string[] } {
  const allowedExhibits = new Set(judgeInput.validAdmittedExhibitIds);
  const allowedTestimony = new Set(judgeInput.validSwornTestimonyIds);
  const invalidIds: string[] = [];

  for (const cite of decision.evidentiaryWeightAnalysis) {
    if (cite.itemType === 'EXHIBIT' && !allowedExhibits.has(cite.itemId)) {
      invalidIds.push(`EXHIBIT:${cite.itemId}`);
    } else if (cite.itemType === 'TESTIMONY' && !allowedTestimony.has(cite.itemId)) {
      invalidIds.push(`TESTIMONY:${cite.itemId}`);
    }
  }
  return { valid: invalidIds.length === 0, invalidIds };
}

export interface OpenAiJudgeClientLike {
  responses: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    create(params: Record<string, unknown>): Promise<any>;
  };
}

export async function renderBlindGptJudicialVerdict(params: {
  caseId: string;
  judgeInput: JudgeSessionInput;
  openAiClientOverride?: OpenAiJudgeClientLike;
  overrideApiKeyForTest?: string | null;
}): Promise<VerdictLockedPublic> {
  await assertWithinDailySpendLimit();
  const { caseId, judgeInput, openAiClientOverride, overrideApiKeyForTest } = params;
  const apiKey =
    overrideApiKeyForTest !== undefined
      ? overrideApiKeyForTest
      : getDedicatedGameProviderKey('OPENAI_API_KEY');

  if (!openAiClientOverride && (!apiKey || !apiKey.trim())) {
    throw new JudgeServiceUnavailableError(
      'This case is pinned to OpenAI GPT, and the dedicated game OpenAI key is unavailable. Judgment is paused safely without switching providers.'
    );
  }

  const model = SERVER_CONFIG.models.judgeGptModel;
  const client: OpenAiJudgeClientLike =
    openAiClientOverride ||
    (new OpenAI({ apiKey: apiKey!, timeout: 120_000, maxRetries: 1 }) as unknown as OpenAiJudgeClientLike);

  const { systemPrompt, userMessageContent } = buildAnthropicJudgePromptMessages(judgeInput);
  const isolatedCacheKey = `trs:judge:${judgeInput.inputRecordHash.slice(0, 16)}`;

  gptJudgeOutboundAuditLog.push({
    auditId: `gjaudit_${crypto.randomBytes(6).toString('hex')}`,
    timestamp: new Date().toISOString(),
    provider: 'openai',
    model,
    inputRecordHash: judgeInput.inputRecordHash,
    systemPrompt,
    userPayloadJson: userMessageContent,
  });
  if (gptJudgeOutboundAuditLog.length > 50) {
    gptJudgeOutboundAuditLog.shift();
  }

  const callGptJudge = async (extraCorrectionInstruction?: string): Promise<JudgeRawDecision> => {
    const startMs = Date.now();
    let resp;
    try {
      resp = await client.responses.create({
        model,
        reasoning: { effort: 'medium' },
        max_output_tokens: 16000,
        prompt_cache_key: isolatedCacheKey,
        prompt_cache_options: { mode: 'implicit', ttl: '30m' },
        text: {
          format: {
            type: 'json_schema',
            name: 'assize_judicial_verdict',
            strict: true,
            schema: JUDGE_RAW_DECISION_JSON_SCHEMA,
          },
        },
        input: [
          {
            role: 'developer',
            content: [
              {
                type: 'input_text',
                text: systemPrompt,
                prompt_cache_breakpoint: { mode: 'explicit' },
              },
            ],
          },
          {
            role: 'user',
            content: [
              {
                type: 'input_text',
                text: userMessageContent,
                prompt_cache_breakpoint: { mode: 'explicit' },
              },
              ...(extraCorrectionInstruction
                ? [
                    {
                      type: 'input_text',
                      text: `\n\n[CITATION VALIDATION REPAIR REQUIRED]: ${extraCorrectionInstruction}`,
                    },
                  ]
                : []),
            ],
          },
        ],
      });
    } catch (err) {
      throw new JudgeServiceUnavailableError(
        `GPT Judge deliberation request failed (${
          err instanceof Error ? err.message : 'provider error'
        }). Judgment is paused safely without switching providers.`
      );
    }

    let inTok = resp.usage?.input_tokens ?? 0;
    let cachedTok = resp.usage?.input_tokens_details?.cached_tokens ?? 0;
    let cacheWriteTok = resp.usage?.input_tokens_details?.cache_write_tokens ?? 0;
    let outTok = resp.usage?.output_tokens ?? 0;

    try {
      if (!resp.output_text) {
        throw new JudgeServiceUnavailableError('GPT Judge returned an empty output.');
      }

      const parsedDecision = JudgeRawDecisionSchema.parse(JSON.parse(resp.output_text));
      parsedDecision.fullWrittenJudgment = unwrapJudgmentMarkdownPreservingAllWords(
        parsedDecision.fullWrittenJudgment
      );
      if (
        /\bVERDICT\s*[:—-]?\s*(?:NOT\s+GUILTY|GUILTY)$/i.test(
          parsedDecision.fullWrittenJudgment.trim()
        )
      ) {
        parsedDecision.fullWrittenJudgment = `${parsedDecision.fullWrittenJudgment.trim()}.`;
      }
      parsedDecision.headlineSummary = unwrapJudgmentMarkdownPreservingAllWords(
        parsedDecision.headlineSummary
      );

      if (
        resp.status === 'incomplete' ||
        !isStructurallyCompleteProse(parsedDecision.fullWrittenJudgment)
      ) {
        try {
          const tailResp = await client.responses.create({
            model,
            reasoning: { effort: 'low' },
            max_output_tokens: 900,
            prompt_cache_key: isolatedCacheKey,
            prompt_cache_options: { mode: 'implicit', ttl: '30m' },
            input: [
              {
                role: 'developer',
                content: [
                  {
                    type: 'input_text',
                    text: systemPrompt,
                    prompt_cache_breakpoint: { mode: 'explicit' },
                  },
                ],
              },
              {
                role: 'user',
                content: `${userMessageContent}\n\n[JUDGMENT COMPLETION RECOVERY]: Your "fullWrittenJudgment" ended mid-sentence at: "${parsedDecision.fullWrittenJudgment.slice(-220)}". Output ONLY the exact remaining plain-text sentences needed to conclude the written judgment and explicit final Verdict line ("Verdict: ${parsedDecision.verdict === 'GUILTY' ? 'Guilty' : 'Not Guilty'}."), with ZERO repetition.`,
              },
            ],
          });
          inTok += tailResp.usage?.input_tokens ?? 0;
          cachedTok += tailResp.usage?.input_tokens_details?.cached_tokens ?? 0;
          cacheWriteTok += tailResp.usage?.input_tokens_details?.cache_write_tokens ?? 0;
          outTok += tailResp.usage?.output_tokens ?? 0;
          const cleanTail = unwrapJudgmentMarkdownPreservingAllWords(tailResp.output_text || '');
          if (cleanTail) {
            parsedDecision.fullWrittenJudgment = mergeContinuationWithoutDuplication(
              parsedDecision.fullWrittenJudgment,
              cleanTail
            );
          }
        } catch {
          // Non-fatal: verify structural completion below
        }
      }

      if (!isStructurallyCompleteProse(parsedDecision.headlineSummary)) {
        parsedDecision.headlineSummary = `${parsedDecision.headlineSummary.replace(/[,;:\s]+$/, '')}.`;
      }

      if (!isStructurallyCompleteProse(parsedDecision.fullWrittenJudgment)) {
        throw new JudgeServiceUnavailableError(
          'GPT Judge written judgment remained structurally incomplete after recovery. Judgment paused safely without locking partial output.'
        );
      }

      return parsedDecision;
    } finally {
      if (inTok > 0 || outTok > 0) {
        await recordProviderUsage({
          caseId,
          provider: 'openai',
          operation: 'blind_judge_verdict',
          model,
          inputTokens: inTok,
          cachedInputTokens: cachedTok,
          cacheWriteInputTokens: cacheWriteTok,
          outputTokens: outTok,
          estimatedCostUsd: computeJudgeGptCostUsd({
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
  };

  let rawDecision: JudgeRawDecision;
  try {
    rawDecision = await callGptJudge();
  } catch (err) {
    if (err instanceof JudgeServiceUnavailableError) throw err;
    try {
      rawDecision = await callGptJudge(
        'Ensure your JSON satisfies every field requirement: "reasonsForOutcome" MUST contain at least 2 distinct items, "acceptedFacts" at least 1 item, "unresolvedOrRejectedPoints" at least 1 item, and "fullWrittenJudgment" at least 150 characters concluding with an explicit Verdict line.'
      );
    } catch (retryErr) {
      if (retryErr instanceof JudgeServiceUnavailableError) throw retryErr;
      throw new JudgeServiceUnavailableError(
        `GPT Judge returned malformed structured output (${
          retryErr instanceof Error ? retryErr.message : 'schema error'
        }). Judgment is paused safely; please retry.`
      );
    }
  }
  let citationCheck = validateGptJudgeCitations(rawDecision, judgeInput);
  if (!citationCheck.valid) {
    rawDecision = await callGptJudge(
      `Your previous draft referenced unavailable IDs (${citationCheck.invalidIds.join(
        ', '
      )}). Re-issue your JSON judgment citing ONLY IDs present in validAdmittedExhibitIds (${
        judgeInput.validAdmittedExhibitIds.join(', ') || 'NONE'
      }) and validSwornTestimonyIds (${judgeInput.validSwornTestimonyIds.join(', ') || 'NONE'}).`
    );
    citationCheck = validateGptJudgeCitations(rawDecision, judgeInput);
    if (!citationCheck.valid) {
      throw new Error(
        `JUDGE_CITATION_VALIDATION_FAILED: Judgment still referenced non-admitted IDs (${citationCheck.invalidIds.join(
          ', '
        )}).`
      );
    }
  }

  const playerRole = judgeInput.caseCaption.playerRole;
  const playerSucceeded =
    (playerRole === 'PROSECUTION' && rawDecision.verdict === 'GUILTY') ||
    (playerRole === 'DEFENCE' && rawDecision.verdict === 'NOT_GUILTY');

  return {
    verdictId: `verdict_${crypto.randomBytes(8).toString('hex')}`,
    caseId,
    verdict: rawDecision.verdict,
    playerSucceeded,
    presidingJudgeName: judgeInput.caseCaption.presidingJudgeName,
    burdenAndStandardApplied: rawDecision.burdenAndStandardApplied,
    headlineSummary: rawDecision.headlineSummary,
    acceptedFacts: rawDecision.acceptedFacts,
    unresolvedOrRejectedPoints: rawDecision.unresolvedOrRejectedPoints,
    evidentiaryWeightAnalysis: rawDecision.evidentiaryWeightAnalysis,
    reasonsForOutcome: rawDecision.reasonsForOutcome,
    fullWrittenJudgment: rawDecision.fullWrittenJudgment,
    inputRecordHash: judgeInput.inputRecordHash,
    provider: 'openai',
    model,
    committedAt: new Date().toISOString(),
    immutableLock: true,
  };
}

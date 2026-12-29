/**
 * THE RECORD STANDS — Isolated Blind GPT Judge Service (`thinkingProvider === 'GPT'`)
 *
 * HARD ARCHITECTURAL ISOLATION BOUNDARY:
 * 1. Uses ONLY its own fresh `OpenAI` client (`gpt-6.2-sol` strong judicial reasoning model).
 * 2. ZERO imports of `anthropic`, `truth-vault`, `umpire`, `notebook`, `referee`,
 *    `opposition`, `fish-live3-bridge`, or `gpt-nonjudge-client`.
 * 3. Accepts ONLY `JudgeSessionInput` (the pure closed projection of admitted exhibits,
 *    non-struck sworn testimony, and final corrected advocacy speeches).
 * 4. Uses an isolated `prompt_cache_key` (`trs:judge:${inputRecordHash.slice(0, 16)}`) that is
 *    NEVER shared with any witness, opposing counsel, referee, or compiler request.
 * 5. If OpenAI is unavailable for a GPT-pinned case, pauses safely with `JudgeServiceUnavailableError`
 *    (HTTP 503) — NEVER switches to Claude or the Umpire!
 */

import crypto from 'node:crypto';
import OpenAI from 'openai';
import {
  isStructurallyCompleteProse,
  mergeContinuationWithoutDuplication,
} from '../../../src/shared/completion-utils.js';
import type { VerdictLockedPublic } from '../../../src/shared/types.js';
import { SERVER_CONFIG, getProviderKey } from '../../config.js';
import {
  assertWithinDailySpendLimit,
  recordProviderUsage,
} from '../../security/session-auth.js';
import type { JudgeSessionInput } from '../projections/case-projections.js';
import {
  JudgeRawDecisionSchema,
  JudgeServiceUnavailableError,
  buildAnthropicJudgePromptMessages,
  validateJudgeCitations,
  type JudgeRawDecision,
} from './anthropic-judge.js';

const JUDGE_RAW_DECISION_JSON_SCHEMA = {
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
} as const;

export interface GptJudgeOutboundAuditRecord {
  auditId: string;
  timestamp: string;
  provider: 'openai';
  model: string;
  inputRecordHash: string;
  systemPrompt: string;
  userPayloadJson: string;
}

const gptJudgeOutboundAuditLog: GptJudgeOutboundAuditRecord[] = [];

export function getGptJudgeOutboundAuditLog(): readonly GptJudgeOutboundAuditRecord[] {
  return gptJudgeOutboundAuditLog;
}

function computeJudgeGptCostUsd(params: {
  model: string;
  inputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}): number {
  const inRate = params.model.includes('6.3-astra') ? 8.0 : 2.0;
  const outRate = params.model.includes('6.3-astra') ? 40.0 : 10.0;
  const cached = Math.max(0, Math.min(params.inputTokens, params.cachedTokens));
  const rem = Math.max(0, params.inputTokens - cached);
  const write = Math.max(0, Math.min(rem, params.cacheWriteTokens));
  const uncached = Math.max(0, rem - write);
  const inCost = uncached * inRate + write * inRate * 1.25 + cached * inRate * 0.05;
  const outCost = Math.max(0, params.outputTokens) * outRate;
  return Number(((inCost + outCost) / 1_000_000).toFixed(6));
}

export async function renderBlindGptJudicialVerdict(params: {
  caseId: string;
  judgeInput: JudgeSessionInput;
  overrideApiKeyForTest?: string | null;
}): Promise<VerdictLockedPublic> {
  await assertWithinDailySpendLimit();
  const { caseId, judgeInput, overrideApiKeyForTest } = params;
  const apiKey =
    overrideApiKeyForTest !== undefined
      ? overrideApiKeyForTest
      : getProviderKey('OPENAI_API_KEY');

  if (!apiKey || !apiKey.trim()) {
    throw new JudgeServiceUnavailableError(
      'This case is pinned to OpenAI GPT, and OpenAI credentials are unavailable. Judgment is paused safely without switching providers.'
    );
  }

  const model = SERVER_CONFIG.models.judgeGptModel;
  const client = new OpenAI({ apiKey, timeout: 120_000, maxRetries: 1 });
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      resp = await (client.responses.create as any)({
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

    if (!resp.output_text) {
      throw new JudgeServiceUnavailableError('GPT Judge returned an empty output.');
    }

    const parsedDecision = JudgeRawDecisionSchema.parse(JSON.parse(resp.output_text));

    if (!isStructurallyCompleteProse(parsedDecision.fullWrittenJudgment)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tailResp = await (client.responses.create as any)({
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
      if (tailResp.output_text?.trim()) {
        parsedDecision.fullWrittenJudgment = mergeContinuationWithoutDuplication(
          parsedDecision.fullWrittenJudgment,
          tailResp.output_text.trim()
        );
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

    return parsedDecision;
  };

  let rawDecision = await callGptJudge();
  let citationCheck = validateJudgeCitations(rawDecision, judgeInput);
  if (!citationCheck.valid) {
    rawDecision = await callGptJudge(
      `Your previous draft referenced unavailable IDs (${citationCheck.invalidIds.join(
        ', '
      )}). Re-issue your JSON judgment citing ONLY IDs present in validAdmittedExhibitIds (${
        judgeInput.validAdmittedExhibitIds.join(', ') || 'NONE'
      }) and validSwornTestimonyIds (${judgeInput.validSwornTestimonyIds.join(', ') || 'NONE'}).`
    );
    citationCheck = validateJudgeCitations(rawDecision, judgeInput);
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

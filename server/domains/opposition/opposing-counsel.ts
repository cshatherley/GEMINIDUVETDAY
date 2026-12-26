/**
 * THE RECORD STANDS — Intelligent Opposing Counsel Service (Section 6)
 *
 * Independently motivated adversary operating EXCLUSIVELY on `OpposingCounselProjection`
 * (disclosed bundle + public court transcript + own strategy brief).
 * ZERO access to `CanonicalTruthPrivate`, `PlayerNotebook`, or Referee hints!
 */

import OpenAI from 'openai';
import type { ObjectionGround } from '../../../src/shared/rules.js';
import type { CasePublic, VoiceReasoningEngine } from '../../../src/shared/types.js';
import {
  SERVER_CONFIG,
  getProviderKey,
  resolveVoiceReasoningEngine,
} from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';
import { buildOpposingCounselProjection } from '../projections/case-projections.js';
import type { OpposingCounselPrivateBrief } from '../truth-vault/schema.js';
import {
  callClaudeNonJudgeJson,
  callClaudeNonJudgeText,
} from '../voice/claude-nonjudge-client.js';

export async function generateOpposingOpeningAddress(
  casePublic: CasePublic,
  brief: OpposingCounselPrivateBrief,
  engine?: VoiceReasoningEngine | string | null
): Promise<string> {
  const proj = buildOpposingCounselProjection(casePublic, brief);
  const sysPrompt = `You are ${brief.fullName}, ${proj.opposingRole} Counsel in the High Court of Assize of New Albion (${brief.advocacyStyle}). Deliver a crisp, persuasive 4-6 sentence spoken Opening Address based ONLY on your disclosed bundle and case theory. Never invent unlisted documents.`;

  if (
    resolveVoiceReasoningEngine(engine) === 'FISH_CLAUDE' &&
    getProviderKey('ANTHROPIC_API_KEY')
  ) {
    const out = await callClaudeNonJudgeText({
      caseId: casePublic.caseId,
      operation: 'opposing_opening_address',
      systemPrompt: sysPrompt,
      userPrompt: JSON.stringify(proj),
      maxTokens: 420,
    });
    if (out) return out;
  }

  const apiKey = getProviderKey('OPENAI_API_KEY');
  if (!apiKey) {
    return `May it please the Bench. As ${proj.opposingRole} Counsel, our case rests squarely on the disclosed record: ${brief.caseTheoryFromDisclosedFile}`;
  }

  const client = new OpenAI({ apiKey, timeout: 45_000 });
  const startMs = Date.now();
  const resp = await client.chat.completions.create({
    model: SERVER_CONFIG.models.opposingCounselModel,
    temperature: 0.65,
    max_completion_tokens: 420,
    messages: [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: JSON.stringify(proj) },
    ],
  });

  await recordProviderUsage({
    caseId: casePublic.caseId,
    provider: 'openai',
    operation: 'opposing_opening_address',
    model: SERVER_CONFIG.models.opposingCounselModel,
    inputTokens: resp.usage?.prompt_tokens ?? 0,
    outputTokens: resp.usage?.completion_tokens ?? 0,
    estimatedCostUsd: 0.004,
    latencyMs: Date.now() - startMs,
  });

  return (
    resp.choices[0]?.message?.content?.trim() ||
    `May it please the Court. ${brief.caseTheoryFromDisclosedFile}`
  );
}

/**
 * Bounded Opposing Counsel Examination / Cross-Examination Turn:
 * Asks ONE pointed, purposeful courtroom question to the active witness AND
 * optionally tenders ONE authenticable priority disclosed exhibit so the
 * trial stays fair, competitive, and taut.
 */
export async function generateOpposingExaminationAction(params: {
  casePublic: CasePublic;
  brief: OpposingCounselPrivateBrief;
  activeWitnessName: string;
  activeWitnessRole: string;
  mode: 'DIRECT' | 'CROSS';
  engine?: VoiceReasoningEngine | string | null;
}): Promise<{
  spokenQuestion: string;
  tenderEvidenceId?: string;
  tenderFoundation?: string;
}> {
  const proj = buildOpposingCounselProjection(params.casePublic, params.brief);
  const unAdmittedPriority = params.brief.priorityExhibitsToTender.find((eid) => {
    const doc = params.casePublic.dossier.find((d) => d.evidenceId === eid);
    if (!doc || doc.exhibitStatus !== 'DISCLOSED_FILE') return false;
    if (doc.authenticityRequirement === 'AGREED_DISCLOSURE') return true;
    return (
      params.casePublic.activeWitnessId !== null &&
      doc.authenticatingCharacterIds.includes(params.casePublic.activeWitnessId)
    );
  });

  const sysPrompt = [
    `You are ${params.brief.fullName}, ${proj.opposingRole} Counsel conducting ${params.mode} examination of ${params.activeWitnessName} (${params.activeWitnessRole}).`,
    params.mode === 'DIRECT'
      ? `Assize Code § 4: Ask ONE clear, NON-LEADING open question eliciting concrete facts helpful to ${proj.opposingRole}.`
      : `Assize Code § 4: Ask ONE surgical, pointed CROSS-EXAMINATION question testing contradictions or weaknesses in the witness's testimony.`,
    `Optionally tender "${unAdmittedPriority || ''}" if non-empty. Never invent non-existent exhibit IDs.`,
    `Return JSON: {"spokenQuestion":"...","tenderEvidenceId":"optional DOC-ID or null","tenderFoundation":"1-sentence foundation if tendering"}`,
  ].join('\n');

  if (
    resolveVoiceReasoningEngine(params.engine) === 'FISH_CLAUDE' &&
    getProviderKey('ANTHROPIC_API_KEY')
  ) {
    try {
      const { parsed } = await callClaudeNonJudgeJson<{
        spokenQuestion?: string;
        tenderEvidenceId?: string | null;
        tenderFoundation?: string;
      }>({
        caseId: params.casePublic.caseId,
        operation: 'opposing_examination_turn',
        tier: 'FAST',
        systemPrompt: sysPrompt,
        userPrompt: JSON.stringify(proj),
        maxTokens: 450,
      });
      const validTender =
        parsed.tenderEvidenceId &&
        proj.disclosedDossier.some(
          (d) => d.evidenceId === parsed.tenderEvidenceId && d.exhibitStatus === 'DISCLOSED_FILE'
        )
          ? parsed.tenderEvidenceId
          : unAdmittedPriority;
      return {
        spokenQuestion:
          parsed.spokenQuestion ||
          `${params.activeWitnessName}, please clarify your exact timing on ${params.casePublic.incidentDate}.`,
        ...(validTender
          ? {
              tenderEvidenceId: validTender,
              tenderFoundation:
                parsed.tenderFoundation ||
                `Tendering ${validTender} from the disclosed bundle into the Court Record.`,
            }
          : {}),
      };
    } catch {
      // fall through
    }
  }

  const apiKey = getProviderKey('OPENAI_API_KEY');
  if (!apiKey) {
    return {
      spokenQuestion:
        params.mode === 'CROSS'
          ? `${params.activeWitnessName}, looking squarely at the disclosed timeline, isn't your present account inconsistent with the contemporaneous records?`
          : `${params.activeWitnessName}, please tell Her Ladyship in your own words what you observed on ${params.casePublic.incidentDate}.`,
      ...(unAdmittedPriority
        ? {
            tenderEvidenceId: unAdmittedPriority,
            tenderFoundation: `Disclosed item ${unAdmittedPriority} bears directly on the statutory elements before the Bench.`,
          }
        : {}),
    };
  }

  const client = new OpenAI({ apiKey, timeout: 40_000 });
  const startMs = Date.now();
  const resp = await client.chat.completions.create({
    model: SERVER_CONFIG.models.opposingCounselModel,
    response_format: { type: 'json_object' },
    temperature: 0.6,
    max_completion_tokens: 450,
    messages: [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: JSON.stringify(proj) },
    ],
  });

  await recordProviderUsage({
    caseId: params.casePublic.caseId,
    provider: 'openai',
    operation: 'opposing_examination_turn',
    model: SERVER_CONFIG.models.opposingCounselModel,
    inputTokens: resp.usage?.prompt_tokens ?? 0,
    outputTokens: resp.usage?.completion_tokens ?? 0,
    estimatedCostUsd: 0.003,
    latencyMs: Date.now() - startMs,
  });

  try {
    const parsed = JSON.parse(resp.choices[0]?.message?.content || '{}') as {
      spokenQuestion?: string;
      tenderEvidenceId?: string | null;
      tenderFoundation?: string;
    };
    const validTender =
      parsed.tenderEvidenceId &&
      proj.disclosedDossier.some(
        (d) => d.evidenceId === parsed.tenderEvidenceId && d.exhibitStatus === 'DISCLOSED_FILE'
      )
        ? parsed.tenderEvidenceId
        : unAdmittedPriority;

    return {
      spokenQuestion:
        parsed.spokenQuestion ||
        `${params.activeWitnessName}, please clarify your exact timing on ${params.casePublic.incidentDate}.`,
      ...(validTender
        ? {
            tenderEvidenceId: validTender,
            tenderFoundation:
              parsed.tenderFoundation ||
              `Tendering ${validTender} from the disclosed bundle into the Court Record.`,
          }
        : {}),
    };
  } catch {
    return {
      spokenQuestion: `${params.activeWitnessName}, how do you reconcile your account with the disclosed records?`,
    };
  }
}

/**
 * Bounded Objection Monitor: checks if Opposing Counsel has a genuine, non-repetitive
 * procedural objection to a player question or exhibit tender (cooldown enforced!).
 */
export function evaluateBoundedOpponentObjection(params: {
  casePublic: CasePublic;
  brief: OpposingCounselPrivateBrief;
  playerQuestionText?: string;
  tenderedEvidenceId?: string;
}): { ground: ObjectionGround; argument: string } | null {
  // Cooldown: never object on consecutive court events (prevents endless objection spam!)
  const recentEvents = params.casePublic.courtEvents.slice(-3);
  if (recentEvents.some((e) => e.eventType === 'OBJECTION_RAISED')) {
    return null;
  }

  if (params.tenderedEvidenceId) {
    const planned = params.brief.exhibitsToChallengeIfOpponentTenders.find(
      (c) => c.evidenceId.toUpperCase() === params.tenderedEvidenceId!.toUpperCase()
    );
    const doc = params.casePublic.dossier.find(
      (d) => d.evidenceId.toUpperCase() === params.tenderedEvidenceId!.toUpperCase()
    );
    if (
      doc &&
      doc.authenticityRequirement === 'REQUIRES_WITNESS_AUTH' &&
      (!params.casePublic.activeWitnessId ||
        !doc.authenticatingCharacterIds.includes(params.casePublic.activeWitnessId))
    ) {
      return {
        ground: 'LACKS_FOUNDATION_OR_PROVENANCE',
        argument:
          planned?.argument ||
          `My Lady, ${doc.evidenceId} lacks foundation under Assize Code § 3 until put to an authenticating witness with personal knowledge.`,
      };
    }
  }

  if (params.playerQuestionText) {
    const q = params.playerQuestionText;
    if (
      params.casePublic.activeExaminationMode === 'DIRECT' &&
      /(isn't it true that|didn't you actually|you would agree that|surely you saw)/i.test(q)
    ) {
      return {
        ground: 'LEADING_ON_DIRECT',
        argument:
          'Objection, My Lady—my learned friend is leading their own witness on a contested matter in chief.',
      };
    }
    if (/(purely guessing|what do you suppose .* was secretly thinking)/i.test(q)) {
      return {
        ground: 'SPECULATION',
        argument:
          'Objection, My Lady—inviting pure conjecture outside the witness’s personal observation.',
      };
    }
  }

  return null;
}

/**
 * Independent Opposing Closing Speech: responds directly to the admitted record
 * AND weaknesses in the player's delivered closing speech without hidden truth!
 */
export async function generateOpposingClosingSpeech(
  casePublic: CasePublic,
  brief: OpposingCounselPrivateBrief,
  engine?: VoiceReasoningEngine | string | null
): Promise<string> {
  const proj = buildOpposingCounselProjection(casePublic, brief);
  const admitted = casePublic.dossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const sysPrompt = [
    `You are ${brief.fullName}, ${proj.opposingRole} Counsel delivering your final spoken Closing Speech before the Presiding Judge of the High Court of Assize of New Albion.`,
    `RULES:`,
    `1. You ONLY know your disclosed bundle, the actually Admitted Exhibits (${admitted.map((a) => `${a.evidenceId}: ${a.title}`).join('; ') || 'NONE ADMITTED'}), the sworn courtroom transcript, and your opponent's closing speech.`,
    `2. Attack any gap where your opponent made claims in closing without admitting the underlying exhibit or eliciting sworn testimony (citing Assize Code § 2 & § 5!).`,
    `3. Argue forcefully and persuasively in 2-3 tight paragraphs of authentic spoken British courtroom advocacy why the Bench should return ${proj.opposingRole === 'PROSECUTION' ? 'GUILTY' : 'NOT GUILTY'}.`,
  ].join('\n');
  const userPayload = JSON.stringify({
    projection: proj,
    admittedExhibitIds: admitted.map((a) => a.evidenceId),
    playerClosingSpeech: casePublic.playerClosingTranscript || '(Waived / Brief closing)',
  });

  if (
    resolveVoiceReasoningEngine(engine) === 'FISH_CLAUDE' &&
    getProviderKey('ANTHROPIC_API_KEY')
  ) {
    const out = await callClaudeNonJudgeText({
      caseId: casePublic.caseId,
      operation: 'opposing_closing_speech',
      systemPrompt: sysPrompt,
      userPrompt: userPayload,
      maxTokens: 750,
    });
    if (out) return out;
  }

  const apiKey = getProviderKey('OPENAI_API_KEY');

  if (!apiKey) {
    return `May it please the Court. Looking strictly at the ${admitted.length} admitted exhibits on the record (${admitted.map((a) => a.evidenceId).join(', ') || 'none'}), ${brief.caseTheoryFromDisclosedFile} Any unsubmitted assertion by my learned friend remains mere advocacy under Assize Code § 5.`;
  }

  const client = new OpenAI({ apiKey, timeout: 60_000 });
  const startMs = Date.now();
  const resp = await client.chat.completions.create({
    model: SERVER_CONFIG.models.opposingCounselModel,
    temperature: 0.6,
    max_completion_tokens: 750,
    messages: [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userPayload },
    ],
  });

  await recordProviderUsage({
    caseId: casePublic.caseId,
    provider: 'openai',
    operation: 'opposing_closing_speech',
    model: SERVER_CONFIG.models.opposingCounselModel,
    inputTokens: resp.usage?.prompt_tokens ?? 0,
    outputTokens: resp.usage?.completion_tokens ?? 0,
    estimatedCostUsd: 0.006,
    latencyMs: Date.now() - startMs,
  });

  return (
    resp.choices[0]?.message?.content?.trim() ||
    `May it please Her Ladyship. On the admitted record before this Court, ${brief.caseTheoryFromDisclosedFile}`
  );
}

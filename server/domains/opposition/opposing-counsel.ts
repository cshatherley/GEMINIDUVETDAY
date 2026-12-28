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

function getJudgeHonorific(presidingJudgeName: string): string {
  if (/^mr\s+justice/i.test(presidingJudgeName)) return 'My Lord';
  if (/^(?:mrs|ms|dame|lady)\s+justice/i.test(presidingJudgeName)) return 'My Lady';
  return 'Your Honour';
}

export async function generateOpposingOpeningAddress(
  casePublic: CasePublic,
  brief: OpposingCounselPrivateBrief,
  engine?: VoiceReasoningEngine | string | null
): Promise<string> {
  const proj = buildOpposingCounselProjection(casePublic, brief);
  const honorific = getJudgeHonorific(proj.presidingJudgeName);
  const sysPrompt = [
    `You are ${brief.fullName}, ${proj.opposingRole} Counsel in the High Court of Assize of New Albion (${brief.advocacyStyle}).`,
    `This is a bench trial heard by a single Presiding Judge (${proj.presidingJudgeName}) sitting WITHOUT a jury — address the Bench as "${honorific}" (never "members of the jury").`,
    `Deliver a crisp, persuasive 5-7 sentence spoken Opening Address based ONLY on your disclosed bundle, the open-court transcript, and your case theory. Never invent unlisted documents or cite private interviews not in your bundle. Output ONLY your spoken words (no asterisks or stage directions).`,
  ].join('\n');

  if (
    resolveVoiceReasoningEngine(engine) === 'FISH_CLAUDE' &&
    getProviderKey('ANTHROPIC_API_KEY')
  ) {
    const out = await callClaudeNonJudgeText({
      caseId: casePublic.caseId,
      operation: 'opposing_opening_address',
      systemPrompt: sysPrompt,
      userPrompt: JSON.stringify(proj),
      maxTokens: 520,
    });
    if (out) return out;
  }

  const apiKey = getProviderKey('OPENAI_API_KEY');
  if (!apiKey) {
    return `May it please ${honorific}. As ${proj.opposingRole} Counsel, our case rests squarely on the disclosed record: ${brief.caseTheoryFromDisclosedFile}`;
  }

  const client = new OpenAI({ apiKey, timeout: 45_000 });
  const startMs = Date.now();
  const resp = await client.chat.completions.create({
    model: SERVER_CONFIG.models.opposingCounselModel,
    temperature: 0.65,
    max_completion_tokens: 520,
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
    `May it please ${honorific}. ${brief.caseTheoryFromDisclosedFile}`
  );
}

/**
 * Bounded, Adaptive Opposing Counsel Examination / Cross-Examination / Re-Examination Step:
 * - Follows up the witness's actual preceding answers and challenges weak points.
 * - Tenders authenticable disclosed exhibits (`priorityExhibitsToTender` or any relevant
 *   unadmitted initial disclosure item authenticable by the active witness or agreed).
 * - Strictly bounded (`DIRECT`: 3–4 questions; `CROSS`: 2–3 questions; `RE_EXAMINATION`: 0–2 questions)
 *   so examinations feel taut, adversarial, and finish cleanly with no endless loops.
 */
export async function generateOpposingExaminationAction(params: {
  casePublic: CasePublic;
  brief: OpposingCounselPrivateBrief;
  activeWitnessName: string;
  activeWitnessRole: string;
  mode: 'DIRECT' | 'CROSS' | 'RE_EXAMINATION';
  questionIndexInPhase?: number; // 0-based count of questions already asked in this phase
  engine?: VoiceReasoningEngine | string | null;
}): Promise<{
  spokenQuestion: string;
  putExhibitIdToWitness?: string;
  tenderEvidenceId?: string;
  tenderFoundation?: string;
  concludePhase: boolean;
}> {
  const proj = buildOpposingCounselProjection(params.casePublic, params.brief);
  const honorific = getJudgeHonorific(proj.presidingJudgeName);
  const askedCount = params.questionIndexInPhase ?? 0;
  const maxForMode =
    params.mode === 'DIRECT' ? 4 : params.mode === 'CROSS' ? 3 : 2;
  const minBeforeConclude =
    params.mode === 'DIRECT' ? 3 : params.mode === 'CROSS' ? 2 : 0;

  if (askedCount >= maxForMode) {
    return {
      spokenQuestion:
        params.mode === 'RE_EXAMINATION'
          ? `No further re-examination, ${honorific}.`
          : `Thank you, ${params.activeWitnessName}. No further questions, ${honorific}.`,
      concludePhase: true,
    };
  }

  // Find exhibits in Opposing Counsel's authorized disclosed dossier that can legitimately be tendered through this witness
  const activeWid = params.casePublic.activeWitnessId;
  const authenticableUnadmitted = proj.disclosedDossier.filter((doc) => {
    if (doc.exhibitStatus === 'ADMITTED') return false;
    if (doc.authenticityRequirement === 'AGREED_DISCLOSURE') return true;
    return activeWid !== null && doc.authenticatingCharacterIds.includes(activeWid);
  });

  // Prioritize witness-specific statements/records first, then agreed priority exhibits
  const witnessSpecificPriority = authenticableUnadmitted.find(
    (doc) =>
      activeWid !== null &&
      doc.authenticatingCharacterIds.includes(activeWid) &&
      (params.brief.priorityExhibitsToTender.includes(doc.evidenceId) ||
        params.mode === 'DIRECT')
  );
  const agreedPriority = authenticableUnadmitted.find((doc) =>
    params.brief.priorityExhibitsToTender.includes(doc.evidenceId)
  );
  const suggestedTenderDoc = witnessSpecificPriority || agreedPriority;

  const modeGuidance =
    params.mode === 'DIRECT'
      ? `Assize Code § 4 (EXAMINATION-IN-CHIEF, Question #${askedCount + 1} of max ${maxForMode}): Ask ONE focused, open question eliciting concrete facts, timeline anchors, or exhibit authentication helpful to ${proj.opposingRole}. Follow up naturally on what ${params.activeWitnessName} just answered rather than repeating earlier questions. Set "concludePhase": true ONLY if you have already asked at least ${minBeforeConclude} questions and established your core points with this witness.`
      : params.mode === 'CROSS'
        ? `Assize Code § 4 (CROSS-EXAMINATION, Question #${askedCount + 1} of max ${maxForMode}): Ask ONE sharp, challenging cross-examination question probing a concrete weakness, gap, motive, or documentary contradiction in ${params.activeWitnessName}'s testimony. Follow up their previous answer relentlessly if they hedged. Set "concludePhase": true ONLY if you have already asked at least ${minBeforeConclude} questions and landed your key challenge.`
        : `Assize Code § 4 (RE-EXAMINATION, Question #${askedCount + 1} of max ${maxForMode}): Inspect the immediately preceding Cross-Examination in recentCourtTranscript. If Cross-Examination exposed an ambiguity or concession that genuinely requires brief clarification, ask ONE narrow non-leading re-examination question strictly arising out of cross-examination ("concludePhase": false). If Cross-Examination left nothing requiring re-examination, set "concludePhase": true and set "spokenQuestion" to "No re-examination, ${honorific}."`;

  const sysPrompt = [
    `You are ${params.brief.fullName}, ${proj.opposingRole} Counsel (${params.brief.advocacyStyle}) before ${proj.presidingJudgeName} (${honorific}, sitting without a jury).`,
    `Active Witness in the Box: ${params.activeWitnessName} (${params.activeWitnessRole}).`,
    modeGuidance,
    suggestedTenderDoc
      ? `Authenticable un-admitted exhibit available right now: "${suggestedTenderDoc.evidenceId}" ("${suggestedTenderDoc.title}"). Put or tender it during this witness's examination if helpful to your case.`
      : `All priority exhibits authenticable by this witness are either already admitted or require another witness.`,
    `Output ONLY valid JSON matching: {"spokenQuestion":"your exact spoken question (no asterisks/stage directions)","putExhibitIdToWitness":"optional DOC-ID to place before witness or null","tenderEvidenceId":"optional DOC-ID to formally tender into Court Record or null","tenderFoundation":"1-sentence foundation under Assize Code § 3 if tendering","concludePhase":false}`,
  ].join('\n');

  const finalizeParsed = (parsed: {
    spokenQuestion?: string;
    putExhibitIdToWitness?: string | null;
    tenderEvidenceId?: string | null;
    tenderFoundation?: string;
    concludePhase?: boolean;
  }) => {
    const canConcludeNow = Boolean(parsed.concludePhase) && askedCount >= minBeforeConclude;
    if (canConcludeNow) {
      return {
        spokenQuestion:
          parsed.spokenQuestion?.trim() ||
          (params.mode === 'RE_EXAMINATION'
            ? `No re-examination, ${honorific}.`
            : `Thank you, ${params.activeWitnessName}. Your witness, Counsel.`),
        concludePhase: true,
      };
    }

    const validTender =
      parsed.tenderEvidenceId &&
      authenticableUnadmitted.some((d) => d.evidenceId === parsed.tenderEvidenceId)
        ? parsed.tenderEvidenceId
        : params.mode === 'DIRECT' && askedCount === 0 && suggestedTenderDoc
          ? suggestedTenderDoc.evidenceId
          : undefined;

    const validPut =
      parsed.putExhibitIdToWitness &&
      proj.disclosedDossier.some((d) => d.evidenceId === parsed.putExhibitIdToWitness)
        ? parsed.putExhibitIdToWitness
        : validTender;

    return {
      spokenQuestion:
        parsed.spokenQuestion?.trim() ||
        `${params.activeWitnessName}, please clarify your account of events on ${params.casePublic.incidentDate}.`,
      ...(validPut ? { putExhibitIdToWitness: validPut } : {}),
      ...(validTender
        ? {
            tenderEvidenceId: validTender,
            tenderFoundation:
              parsed.tenderFoundation?.trim() ||
              `${honorific}, ${proj.opposingRole === 'PROSECUTION' ? 'the Crown' : 'the Defence'} tenders ${validTender} into the Court Record under Assize Code § 3.`,
          }
        : {}),
      concludePhase: false,
    };
  };

  if (
    resolveVoiceReasoningEngine(params.engine) === 'FISH_CLAUDE' &&
    getProviderKey('ANTHROPIC_API_KEY')
  ) {
    try {
      const { parsed } = await callClaudeNonJudgeJson<{
        spokenQuestion?: string;
        putExhibitIdToWitness?: string | null;
        tenderEvidenceId?: string | null;
        tenderFoundation?: string;
        concludePhase?: boolean;
      }>({
        caseId: params.casePublic.caseId,
        operation: 'opposing_examination_turn',
        tier: 'FAST',
        systemPrompt: sysPrompt,
        userPrompt: JSON.stringify(proj),
        maxTokens: 500,
      });
      return finalizeParsed(parsed);
    } catch {
      // fall through
    }
  }

  const apiKey = getProviderKey('OPENAI_API_KEY');
  if (!apiKey) {
    if (params.mode === 'RE_EXAMINATION') {
      return { spokenQuestion: `No re-examination, ${honorific}.`, concludePhase: true };
    }
    return finalizeParsed({
      spokenQuestion:
        params.mode === 'CROSS'
          ? `${params.activeWitnessName}, looking squarely at the disclosed timeline, how do you reconcile your present testimony with the contemporaneous records?`
          : `${params.activeWitnessName}, please tell ${honorific} in your own words what you observed on ${params.casePublic.incidentDate}.`,
      tenderEvidenceId: suggestedTenderDoc?.evidenceId ?? null,
    });
  }

  const client = new OpenAI({ apiKey, timeout: 40_000 });
  const startMs = Date.now();
  const resp = await client.chat.completions.create({
    model: SERVER_CONFIG.models.opposingCounselModel,
    response_format: { type: 'json_object' },
    temperature: 0.6,
    max_completion_tokens: 500,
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
      putExhibitIdToWitness?: string | null;
      tenderEvidenceId?: string | null;
      tenderFoundation?: string;
      concludePhase?: boolean;
    };
    return finalizeParsed(parsed);
  } catch {
    return {
      spokenQuestion: `${params.activeWitnessName}, how do you reconcile your account with the disclosed records?`,
      concludePhase: false,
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
  const judgeProfile = params.casePublic.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
  const honorific = getJudgeHonorific(judgeProfile?.fullName || '');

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
          `${honorific}, ${doc.evidenceId} lacks foundation under Assize Code § 3 until put to an authenticating witness with personal knowledge.`,
      };
    }
  }

  // Cooldown for question objections: never object on consecutive court events (prevents endless objection spam!)
  const recentEvents = params.casePublic.courtEvents.slice(-3);
  if (recentEvents.some((e) => e.eventType === 'OBJECTION_RAISED')) {
    return null;
  }

  if (params.playerQuestionText) {
    const q = params.playerQuestionText;
    if (
      (params.casePublic.activeExaminationMode === 'DIRECT' ||
        params.casePublic.activeExaminationMode === 'RE_EXAMINATION') &&
      /(isn't it true that|didn't you actually|you would agree that|surely you saw|isn't it obvious that)/i.test(q)
    ) {
      return {
        ground: 'LEADING_ON_DIRECT',
        argument: `Objection, ${honorific}—my learned friend is leading their own witness on a contested matter.`,
      };
    }
    if (/(purely guessing|what do you suppose .* was secretly thinking|speculate on what)/i.test(q)) {
      return {
        ground: 'SPECULATION',
        argument: `Objection, ${honorific}—inviting pure conjecture outside the witness’s personal observation.`,
      };
    }
  }

  return null;
}

/**
 * Independent Opposing Closing Speech: synthesizes the admitted record and attacks
 * evidentiary gaps without hidden truth!
 */
export async function generateOpposingClosingSpeech(
  casePublic: CasePublic,
  brief: OpposingCounselPrivateBrief,
  engine?: VoiceReasoningEngine | string | null
): Promise<string> {
  const proj = buildOpposingCounselProjection(casePublic, brief);
  const honorific = getJudgeHonorific(proj.presidingJudgeName);
  const admitted = casePublic.dossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const admittedIdsSet = new Set(admitted.map((a) => a.evidenceId.toUpperCase()));
  const nonAdmittedIds = casePublic.dossier
    .filter((d) => !admittedIdsSet.has(d.evidenceId.toUpperCase()))
    .map((d) => d.evidenceId);
  const hasOpponentSpokenClosing = Boolean(casePublic.playerClosingTranscript?.trim());

  const closingScopedProjection = {
    ...proj,
    // Assize Code § 2 & § 5: Once evidence closes, Closing Speeches may ONLY cite ADMITTED exhibits
    // and never smuggle unadmitted or excluded exhibit IDs/contents before the Blind Judge.
    disclosedDossier: proj.disclosedDossier.filter((d) => d.exhibitStatus === 'ADMITTED'),
  };

  const scrubNonAdmittedIds = (speech: string): string => {
    let out = speech;
    for (const badId of nonAdmittedIds) {
      const escaped = badId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), 'unadmitted material');
    }
    return out;
  };

  const sysPrompt = [
    `You are ${brief.fullName}, ${proj.opposingRole} Counsel delivering your final spoken Closing Speech before ${proj.presidingJudgeName} (${honorific}, sitting without a jury) in the High Court of Assize of New Albion.`,
    `RULES:`,
    `1. You ONLY cite actually Admitted Exhibits (${admitted.map((a) => `${a.evidenceId}: ${a.title}`).join('; ') || 'NONE ADMITTED'}), the non-struck courtroom transcript, and (if already delivered) your opponent's closing speech.`,
    hasOpponentSpokenClosing
      ? `2. Respond directly to your opponent's delivered closing speech and attack any gap where they relied on un-admitted claims or unproven assertions (citing Assize Code § 2 & § 5).`
      : `2. As Crown Counsel addressing the Bench first before the Defence's final reply, marshal the Admitted Exhibits and sworn testimony methodically against each statutory element and pre-empt the Defence's strongest points.`,
    `3. STRICT RECORD ISOLATION: NEVER cite or name any exhibit ID outside the Admitted Exhibits list (${admitted.map((a) => a.evidenceId).join(', ') || 'NONE'}).`,
    `4. Argue forcefully and persuasively in 2-3 tight paragraphs of authentic spoken British courtroom advocacy why the Bench should return ${proj.opposingRole === 'PROSECUTION' ? 'GUILTY' : 'NOT GUILTY'}. Output ONLY spoken words (never address a jury, no asterisks).`,
  ].join('\n');
  const userPayload = JSON.stringify({
    projection: closingScopedProjection,
    admittedExhibitIds: admitted.map((a) => a.evidenceId),
    opponentClosingSpeechIfDelivered:
      casePublic.playerClosingTranscript || '(Not yet delivered — you are addressing the Bench first)',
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
    if (out) return scrubNonAdmittedIds(out);
  }

  const apiKey = getProviderKey('OPENAI_API_KEY');

  if (!apiKey) {
    return scrubNonAdmittedIds(
      `May it please ${honorific}. Looking strictly at the ${admitted.length} admitted exhibits on the record (${admitted.map((a) => a.evidenceId).join(', ') || 'none'}), ${brief.caseTheoryFromDisclosedFile} Any unsubmitted assertion remains mere advocacy under Assize Code § 5.`
    );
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

  return scrubNonAdmittedIds(
    resp.choices[0]?.message?.content?.trim() ||
      `May it please ${honorific}. On the admitted record before this Court, ${brief.caseTheoryFromDisclosedFile}`
  );
}

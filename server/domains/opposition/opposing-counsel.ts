/**
 * THE RECORD STANDS — Intelligent Opposing Counsel Service (Section 6 + Part 1 Fixes #1, #8, #10, #12, #14, #40, #41)
 *
 * Independently motivated adversary operating EXCLUSIVELY on `OpposingCounselProjection`
 * (disclosed bundle + public court transcript + own strategy brief).
 * ZERO access to `CanonicalTruthPrivate`, `PlayerNotebook`, or Referee hints!
 */

import OpenAI from 'openai';
import {
  getJudicialFormsOfAddress,
  isStructurallyCompleteProse,
  mergeContinuationWithoutDuplication,
  sanitizeBenchFormsOfAddress,
  stripAllStageDirections,
} from '../../../src/shared/completion-utils.js';
import type { AdvocateRole, ObjectionGround } from '../../../src/shared/rules.js';
import type {
  CasePublic,
  EvidenceItemPublic,
  VoiceReasoningEngine,
} from '../../../src/shared/types.js';
import {
  SERVER_CONFIG,
  getProviderKey,
} from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';
import {
  buildOpposingCounselProjection,
  collectUsedInOpenCourtEvidenceIds,
  isDossierItemVisibleToOpposingCounsel,
} from '../projections/case-projections.js';
import type { OpposingCounselPrivateBrief } from '../truth-vault/schema.js';
import {
  callClaudeNonJudgeJson,
  callClaudeNonJudgeText,
} from '../voice/claude-nonjudge-client.js';

function shouldUseClaudeTextReasoning(engine?: VoiceReasoningEngine | string | null): boolean {
  return engine !== 'OPENAI_LIVE' && Boolean(getProviderKey('ANTHROPIC_API_KEY'));
}

function cleanAdvocacySpeech(raw: string, presidingJudgeName: string): string {
  return sanitizeBenchFormsOfAddress(stripAllStageDirections(raw), presidingJudgeName);
}

/**
 * Generates an exhibit-specific tender foundation citing the document's title, date,
 * provenance/authenticity basis, and concrete evidentiary purpose (#10 — never a generic stock sentence).
 */
export function buildTailoredExhibitFoundation(params: {
  doc: Pick<
    EvidenceItemPublic,
    'evidenceId' | 'title' | 'documentDate' | 'provenanceSummary' | 'authenticityRequirement' | 'category'
  >;
  tenderingSide: AdvocateRole;
  presidingJudgeName: string;
  activeWitnessName?: string | null;
}): string {
  const addr = getJudicialFormsOfAddress(params.presidingJudgeName);
  const sideLabel = params.tenderingSide === 'PROSECUTION' ? 'the Crown' : 'the Defence';
  const dateClause = params.doc.documentDate ? `, dated ${params.doc.documentDate}` : '';
  const provSnippet = (params.doc.provenanceSummary || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '');
  const authBasis =
    params.doc.authenticityRequirement === 'AGREED_DISCLOSURE'
      ? provSnippet
        ? `produced from ${provSnippet.charAt(0).toLowerCase() + provSnippet.slice(1)}`
        : 'of agreed provenance in the disclosed bundle'
      : params.activeWitnessName
        ? `authenticated in open court through ${params.activeWitnessName}`
        : 'authenticated under Assize Code § 3';

  const purposeByCategory: Record<string, string> = {
    WITNESS_STATEMENTS: 'as the witness’s signed account relevant to the matters in issue',
    INTERVIEW_TRANSCRIPTS: 'to establish the witness’s recorded prior answers put in examination',
    FORENSIC_AND_TECHNICAL: 'to establish the technical examination findings and device provenance',
    LOGS_AND_RECORDS: 'to establish the contemporaneous logged entries and timings recorded therein',
    CORRESPONDENCE: 'to establish the contemporaneous communication between the parties named',
    VISUAL_EXHIBITS: 'to place the contemporaneous physical record recorded on its face before the Court',
    AUDIO_EXHIBITS: 'to place the recorded audio communication and its provenance on the Court Record',
    INCIDENT_REPORTS: 'to establish the recorded operational report and chronology',
  };
  const purpose =
    purposeByCategory[params.doc.category] ||
    'as contemporaneous documentary evidence bearing on the indictment';

  return `${addr.directVocative}, ${sideLabel} tenders ${params.doc.evidenceId} ("${params.doc.title}"${dateClause}), ${authBasis}, ${purpose} under Assize Code § 3.`;
}

async function completeOpenAiProseWithRecovery(params: {
  caseId: string;
  operation: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  temperature?: number;
}): Promise<string | null> {
  const apiKey = getProviderKey('OPENAI_API_KEY');
  if (!apiKey) return null;

  const client = new OpenAI({ apiKey, timeout: 60_000 });
  const startMs = Date.now();
  const resp = await client.chat.completions.create({
    model: SERVER_CONFIG.models.opposingCounselModel,
    temperature: params.temperature ?? 0.6,
    max_completion_tokens: params.maxTokens,
    messages: [
      { role: 'system', content: params.systemPrompt },
      { role: 'user', content: params.userPrompt },
    ],
  });

  let accumulated = stripAllStageDirections(resp.choices[0]?.message?.content?.trim() || '');
  let finishReason = resp.choices[0]?.finish_reason;
  let totalIn = resp.usage?.prompt_tokens ?? 0;
  let totalOut = resp.usage?.completion_tokens ?? 0;

  if (
    accumulated &&
    (finishReason === 'length' || !isStructurallyCompleteProse(accumulated))
  ) {
    try {
      const tailAnchor = accumulated.slice(-260);
      const cont = await client.chat.completions.create({
        model: SERVER_CONFIG.models.opposingCounselModel,
        temperature: 0.4,
        max_completion_tokens: 900,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt },
          { role: 'assistant', content: accumulated },
          {
            role: 'user',
            content: `Your speech stopped early right at: "${tailAnchor}". Output ONLY the remaining continuation from that exact cut-off point (completing any cut-off word) to a natural concluding sentence. Do NOT repeat earlier paragraphs.`,
          },
        ],
      });
      const delta = stripAllStageDirections(cont.choices[0]?.message?.content?.trim() || '');
      totalIn += cont.usage?.prompt_tokens ?? 0;
      totalOut += cont.usage?.completion_tokens ?? 0;
      finishReason = cont.choices[0]?.finish_reason;
      if (delta) {
        accumulated = mergeContinuationWithoutDuplication(accumulated, delta);
      }
    } catch {
      // Preserve primary speech text if continuation recovery fails
    }
  }

  await recordProviderUsage({
    caseId: params.caseId,
    provider: 'openai',
    operation: params.operation,
    model: SERVER_CONFIG.models.opposingCounselModel,
    inputTokens: totalIn,
    outputTokens: totalOut,
    estimatedCostUsd: Number(((totalIn * 2.5 + totalOut * 10) / 1_000_000).toFixed(6)),
    latencyMs: Date.now() - startMs,
  });

  return accumulated || null;
}

export async function generateOpposingOpeningAddress(
  casePublic: CasePublic,
  brief: OpposingCounselPrivateBrief,
  engine?: VoiceReasoningEngine | string | null
): Promise<string> {
  const proj = buildOpposingCounselProjection(casePublic, brief);
  const addr = getJudicialFormsOfAddress(proj.presidingJudgeName);
  const sysPrompt = [
    `You are ${brief.fullName}, ${proj.opposingRole} Counsel in the High Court of Assize of New Albion (${brief.advocacyStyle}).`,
    `BENCH TRIAL FORM OF ADDRESS: This trial is heard by a single Presiding Judge (${proj.presidingJudgeName}) sitting ALONE WITHOUT A JURY. Address the Judge strictly as "${addr.directVocative}" or "${addr.referential}" (NEVER say "members of the jury", "ladies and gentlemen", or address a male judge as "My Lady" / female judge as "My Lord").`,
    `Deliver a crisp, persuasive 5-7 sentence spoken Opening Address based ONLY on the exhibits you actually intend and are able to adduce in court and your case theory. Never invent unlisted documents or cite private interviews not in your bundle. Output ONLY your spoken words (no asterisks or stage directions) and end with a complete concluding sentence.`,
  ].join('\n');

  if (shouldUseClaudeTextReasoning(engine)) {
    const out = await callClaudeNonJudgeText({
      caseId: casePublic.caseId,
      operation: 'opposing_opening_address',
      systemPrompt: sysPrompt,
      userPrompt: JSON.stringify(proj),
      maxTokens: 1400,
    });
    if (out) return cleanAdvocacySpeech(out, proj.presidingJudgeName);
  }

  const openAiOut = await completeOpenAiProseWithRecovery({
    caseId: casePublic.caseId,
    operation: 'opposing_opening_address',
    systemPrompt: sysPrompt,
    userPrompt: JSON.stringify(proj),
    maxTokens: 1400,
    temperature: 0.65,
  });
  if (openAiOut) {
    return cleanAdvocacySpeech(openAiOut, proj.presidingJudgeName);
  }

  return cleanAdvocacySpeech(
    `May it please ${addr.directVocative}. As ${proj.opposingRole} Counsel, our case rests squarely on the disclosed record: ${brief.caseTheoryFromDisclosedFile}`,
    proj.presidingJudgeName
  );
}

/**
 * Bounded, Adaptive Opposing Counsel Examination / Cross-Examination / Re-Examination Step:
 * - Follows up the witness's actual preceding answers and challenges weak points.
 * - Sustained objections do NOT consume the examination question allowance (`questionIndexInPhase`),
 *   and Opposing Counsel is explicitly prompted to rephrase cleanly (#8, #41), bounded by a
 *   separate raw-attempt safety ceiling (`maxRawSafetyCeiling`) to prevent endless loops.
 * - Generates exhibit-specific tender foundations (#10) and puts tendered exhibits before the witness (#11).
 */
export async function generateOpposingExaminationAction(params: {
  casePublic: CasePublic;
  brief: OpposingCounselPrivateBrief;
  activeWitnessName: string;
  activeWitnessRole: string;
  mode: 'DIRECT' | 'CROSS' | 'RE_EXAMINATION';
  questionIndexInPhase?: number; // 0-based count of EFFECTIVE (non-struck) questions asked in this phase
  rawAttemptsInPhase?: number; // 0-based total attempts including struck questions (loop safety ceiling #41)
  engine?: VoiceReasoningEngine | string | null;
}): Promise<{
  spokenQuestion: string;
  putExhibitIdToWitness?: string;
  tenderEvidenceId?: string;
  tenderFoundation?: string;
  concludePhase: boolean;
}> {
  const proj = buildOpposingCounselProjection(params.casePublic, params.brief);
  const usedInOpenCourt = collectUsedInOpenCourtEvidenceIds(params.casePublic);
  const addr = getJudicialFormsOfAddress(proj.presidingJudgeName);
  const honorific = addr.directVocative;
  const askedCount = params.questionIndexInPhase ?? 0;
  const rawAttempts = params.rawAttemptsInPhase ?? askedCount;

  const maxForMode =
    params.mode === 'DIRECT' ? 4 : params.mode === 'CROSS' ? 3 : 2;
  const maxRawSafetyCeiling =
    params.mode === 'DIRECT' ? 8 : params.mode === 'CROSS' ? 7 : 5;
  const minBeforeConclude =
    params.mode === 'DIRECT' ? 3 : params.mode === 'CROSS' ? 2 : 0;

  if (askedCount >= maxForMode || rawAttempts >= maxRawSafetyCeiling) {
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

  const sustainedNotice = proj.lastSustainedObjectionAgainstOpponent
    ? [
        `URGENT PROCEDURAL REPHRASE REQUIRED (Assize Code § 4):`,
        `Your immediately preceding question ("${proj.lastSustainedObjectionAgainstOpponent.struckQuestionText}") was STRUCK on a SUSTAINED objection (${proj.lastSustainedObjectionAgainstOpponent.strikeReason}).`,
        `That struck question did NOT consume your question allowance — you are still on effective Question #${askedCount + 1} of ${maxForMode} (attempt ${rawAttempts + 1} of safety ceiling ${maxRawSafetyCeiling}).`,
        `Do NOT give up and do NOT set "concludePhase": true! Rephrase that exact topic into a proper, open, non-leading, admissible question (e.g. ask open "what / which / whom / how" questions without supplying the answer inside the question).`,
      ].join(' ')
    : '';

  const modeGuidance =
    params.mode === 'DIRECT'
      ? `Assize Code § 4 (EXAMINATION-IN-CHIEF, Effective Question #${askedCount + 1} of max ${maxForMode}): Ask ONE focused, strictly NON-LEADING open question ("What...", "Where...", "Who...", "Please describe...") eliciting concrete facts, timeline anchors, or exhibit authentication helpful to ${proj.opposingRole}. NEVER supply the desired answer inside a direct-examination question. Follow up naturally on what ${params.activeWitnessName} just answered. Set "concludePhase": true ONLY if you have already completed at least ${minBeforeConclude} effective non-struck questions and established your core points.`
      : params.mode === 'CROSS'
        ? `Assize Code § 4 (CROSS-EXAMINATION, Effective Question #${askedCount + 1} of max ${maxForMode}): Ask ONE sharp, challenging cross-examination question probing a concrete weakness, gap, motive, or documentary contradiction in ${params.activeWitnessName}'s testimony. Follow up their previous answer relentlessly if they hedged. Set "concludePhase": true ONLY if you have already completed at least ${minBeforeConclude} effective non-struck questions and landed your key challenge.`
        : `Assize Code § 4 (RE-EXAMINATION, Effective Question #${askedCount + 1} of max ${maxForMode}): Inspect the immediately preceding Cross-Examination in recentCourtTranscript. If Cross-Examination exposed an ambiguity or concession that genuinely requires brief clarification, ask ONE narrow non-leading re-examination question strictly arising out of cross-examination ("concludePhase": false). If Cross-Examination left nothing requiring re-examination, set "concludePhase": true and set "spokenQuestion" to "No re-examination, ${honorific}."`;

  const sysPrompt = [
    `You are ${params.brief.fullName}, ${proj.opposingRole} Counsel (${params.brief.advocacyStyle}) before ${proj.presidingJudgeName} (address strictly as "${honorific}", bench trial without a jury).`,
    `Active Witness in the Box: ${params.activeWitnessName} (${params.activeWitnessRole}).`,
    modeGuidance,
    ...(sustainedNotice ? [sustainedNotice] : []),
    suggestedTenderDoc
      ? `Authenticable un-admitted exhibit available right now: "${suggestedTenderDoc.evidenceId}" ("${suggestedTenderDoc.title}", ${suggestedTenderDoc.documentDate || 'undated'}). Put it before the witness and tender it with a specific evidentiary foundation fitting "${suggestedTenderDoc.title}" if helpful to your case.`
      : `All priority exhibits authenticable by this witness are either already admitted or require another witness.`,
    `Output ONLY valid JSON matching: {"spokenQuestion":"your exact spoken question (no asterisks/stage directions)","putExhibitIdToWitness":"optional DOC-ID to place before witness or null","tenderEvidenceId":"optional DOC-ID to formally tender into Court Record or null","tenderFoundation":"1-sentence exhibit-specific foundation naming the exhibit's provenance and relevance under Assize Code § 3 if tendering","concludePhase":false}`,
  ].join('\n');

  const finalizeParsed = (parsed: {
    spokenQuestion?: string;
    putExhibitIdToWitness?: string | null;
    tenderEvidenceId?: string | null;
    tenderFoundation?: string;
    concludePhase?: boolean;
  }) => {
    const blockedFromGivingUpAfterStrike =
      Boolean(proj.lastSustainedObjectionAgainstOpponent) &&
      params.mode !== 'RE_EXAMINATION' &&
      rawAttempts < maxRawSafetyCeiling - 1;

    const canConcludeNow =
      Boolean(parsed.concludePhase) &&
      !blockedFromGivingUpAfterStrike &&
      (params.mode === 'RE_EXAMINATION' || askedCount >= minBeforeConclude);

    if (canConcludeNow) {
      return {
        spokenQuestion: cleanAdvocacySpeech(
          parsed.spokenQuestion?.trim() ||
            (params.mode === 'RE_EXAMINATION'
              ? `No re-examination, ${honorific}.`
              : `Thank you, ${params.activeWitnessName}. No further questions, ${honorific}.`),
          proj.presidingJudgeName
        ),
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

    const fullDoc = validTender
      ? params.casePublic.dossier.find(
          (d) =>
            d.evidenceId === validTender &&
            isDossierItemVisibleToOpposingCounsel(d, usedInOpenCourt)
        )
      : undefined;

    const rawFoundation = parsed.tenderFoundation?.trim() || '';
    const isGenericStockFoundation =
      !rawFoundation ||
      rawFoundation.length < 36 ||
      /^my\s+(?:lord|lady),\s+the\s+(?:crown|defence)\s+tenders\s+doc-\d+\s+into\s+the\s+court\s+record\s+under\s+assize\s+code/i.test(
        rawFoundation
      );

    const tailoredFoundation =
      validTender && fullDoc
        ? isGenericStockFoundation
          ? buildTailoredExhibitFoundation({
              doc: fullDoc,
              tenderingSide: proj.opposingRole,
              presidingJudgeName: proj.presidingJudgeName,
              activeWitnessName: params.activeWitnessName,
            })
          : cleanAdvocacySpeech(rawFoundation, proj.presidingJudgeName)
        : undefined;

    const fallbackQuestion = proj.lastSustainedObjectionAgainstOpponent
      ? `Let me put the question in open form, ${params.activeWitnessName}: looking only at what is before you, what occurred next and which details can you confirm from your own knowledge?`
      : `${params.activeWitnessName}, please clarify your account of events on ${params.casePublic.incidentDate}.`;

    const chosenQuestion =
      parsed.concludePhase && blockedFromGivingUpAfterStrike
        ? fallbackQuestion
        : parsed.spokenQuestion?.trim() || fallbackQuestion;

    return {
      spokenQuestion: cleanAdvocacySpeech(chosenQuestion, proj.presidingJudgeName),
      ...(validPut ? { putExhibitIdToWitness: validPut } : {}),
      ...(validTender
        ? {
            tenderEvidenceId: validTender,
            tenderFoundation: tailoredFoundation,
          }
        : {}),
      concludePhase: false,
    };
  };

  if (shouldUseClaudeTextReasoning(params.engine)) {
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
        maxTokens: 650,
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
    temperature: 0.55,
    max_completion_tokens: 650,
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
    return finalizeParsed({});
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
  const judgeName = judgeProfile?.fullName || '';
  const honorific = getJudicialFormsOfAddress(judgeName).directVocative;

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
        argument: cleanAdvocacySpeech(
          planned?.argument ||
            `${honorific}, ${doc.evidenceId} ("${doc.title}") lacks foundation under Assize Code § 3 until put to an authenticating witness with personal knowledge.`,
          judgeName
        ),
      };
    }
  }

  // Cooldown for question objections: never object on consecutive court events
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

const GENERIC_DOC_TITLE_STOPWORDS = new Set([
  'witness',
  'statement',
  'statements',
  'interview',
  'record',
  'records',
  'report',
  'reports',
  'extract',
  'extracts',
  'photograph',
  'photographs',
  'photographic',
  'macro',
  'plate',
  'document',
  'documents',
  'exhibit',
  'exhibits',
  'summary',
  'dated',
  'page',
  'pages',
  'entry',
  'entries',
  'personal',
  'private',
  'recovered',
  'unsigned',
  'unverified',
  'itemised',
  'official',
  'duplicate',
  'digital',
  'electronic',
  'audit',
  'export',
  'supplemental',
  'certified',
  'agreed',
  'forensic',
  'signed',
  'handwritten',
  'attached',
  'anonymous',
  'printout',
  'mobile',
  'carrier',
  'call',
  'detail',
  'details',
  'porter',
  'station',
  'equipment',
  'sign',
  'cash',
  'deposit',
  'advice',
  'clearing',
  'bank',
  'financial',
  'intelligence',
  'return',
  'counter',
  'credit',
  'receipt',
  'dining',
  'supper',
  'bill',
  'table',
  'front',
  'reverse',
  'letter',
  'coat',
  'locker',
  'courier',
  'message',
  'screenshot',
  'voicemail',
  'left',
  'note',
  'tool',
  'register',
  'ledger',
  'manual',
  'crimping',
  'pliers',
  'transit',
  'crate',
  'lead',
  'seal',
  'scenes',
  'crime',
  'unit',
  'property',
  'bag',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]);

const GENERIC_TITLE_CASE_LEADING_WORDS = new Set([
  'unsigned',
  'unverified',
  'recovered',
  'itemised',
  'supplemental',
  'certified',
  'handwritten',
  'attached',
  'recorded',
  'produced',
  'photographed',
  'agreed',
  'forensic',
  'private',
  'personal',
  'mobile',
  'manual',
  'counter',
  'cash',
  'macro',
  'digital',
  'electronic',
  'official',
  'anonymous',
  'signed',
]);

const COMMON_ENGLISH_STOPWORDS = new Set([
  'about',
  'above',
  'accused',
  'after',
  'again',
  'against',
  'alleged',
  'alone',
  'along',
  'already',
  'also',
  'although',
  'always',
  'among',
  'another',
  'anyone',
  'anything',
  'appear',
  'appears',
  'argument',
  'around',
  'assize',
  'authority',
  'back',
  'because',
  'before',
  'being',
  'below',
  'bench',
  'between',
  'beyond',
  'both',
  'burden',
  'called',
  'came',
  'cannot',
  'case',
  'charge',
  'charged',
  'clear',
  'clearly',
  'clock',
  'closed',
  'closing',
  'code',
  'conduct',
  'confirm',
  'confirmed',
  'consider',
  'contrary',
  'could',
  'counsel',
  'count',
  'counts',
  'court',
  'crown',
  'date',
  'defence',
  'defense',
  'detail',
  'details',
  'direct',
  'disclosed',
  'disclosure',
  'dispute',
  'does',
  'done',
  'doubt',
  'drift',
  'during',
  'each',
  'either',
  'element',
  'elements',
  'entered',
  'entire',
  'established',
  'even',
  'evening',
  'every',
  'evidence',
  'examination',
  'exhibit',
  'exhibits',
  'explain',
  'explained',
  'explains',
  'fact',
  'facts',
  'failed',
  'finding',
  'findings',
  'first',
  'found',
  'fourth',
  'friend',
  'from',
  'further',
  'gave',
  'given',
  'guilty',
  'have',
  'having',
  'heard',
  'held',
  'high',
  'holder',
  'honour',
  'hour',
  'hours',
  'however',
  'identified',
  'indictment',
  'individual',
  'inference',
  'intent',
  'into',
  'invite',
  'invites',
  'issue',
  'itself',
  'judge',
  'judgment',
  'just',
  'justice',
  'kept',
  'knew',
  'know',
  'known',
  'lady',
  'ladyship',
  'lawful',
  'learned',
  'leave',
  'leaves',
  'left',
  'less',
  'look',
  'looked',
  'looking',
  'lord',
  'lordship',
  'made',
  'make',
  'makes',
  'making',
  'matter',
  'matters',
  'means',
  'might',
  'minute',
  'minutes',
  'more',
  'morning',
  'most',
  'much',
  'named',
  'never',
  'night',
  'nobody',
  'nothing',
  'number',
  'offence',
  'office',
  'officer',
  'only',
  'open',
  'opened',
  'other',
  'others',
  'ought',
  'person',
  'place',
  'placed',
  'please',
  'point',
  'pointed',
  'points',
  'position',
  'present',
  'prosecution',
  'prove',
  'proved',
  'proves',
  'proving',
  'public',
  'question',
  'questions',
  'quite',
  'rather',
  'reasonable',
  'record',
  'recorded',
  'records',
  'relies',
  'remain',
  'remained',
  'remains',
  'respectfully',
  'return',
  'right',
  'said',
  'says',
  'second',
  'seconds',
  'section',
  'seen',
  'shown',
  'shows',
  'simple',
  'simply',
  'since',
  'single',
  'someone',
  'spoken',
  'standard',
  'state',
  'stated',
  'statement',
  'statutory',
  'still',
  'submission',
  'submit',
  'submits',
  'submitted',
  'such',
  'suggest',
  'suggested',
  'suggests',
  'sure',
  'sworn',
  'taken',
  'testified',
  'testimony',
  'than',
  'that',
  'their',
  'them',
  'then',
  'there',
  'therefore',
  'these',
  'they',
  'thing',
  'things',
  'third',
  'this',
  'those',
  'though',
  'three',
  'through',
  'time',
  'times',
  'today',
  'together',
  'told',
  'took',
  'total',
  'trial',
  'true',
  'truth',
  'under',
  'until',
  'upon',
  'verdict',
  'very',
  'well',
  'went',
  'were',
  'what',
  'when',
  'whether',
  'which',
  'while',
  'whilst',
  'whole',
  'whose',
  'with',
  'within',
  'without',
  'witness',
  'witnesses',
  'words',
  'would',
]);

const MONTH_NAME_TO_NUM: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const SPOKEN_ORDINAL_DAY_TO_NUM: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  'twenty-first': 21,
  'twenty-second': 22,
  'twenty-third': 23,
  'twenty-fourth': 24,
  'twenty-fifth': 25,
  'twenty-sixth': 26,
  'twenty-seventh': 27,
  'twenty-eighth': 28,
  'twenty-ninth': 29,
  thirtieth: 30,
  'thirty-first': 31,
};

const MONTH_PATTERN_SRC =
  'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';

/**
 * A2: Extracts calendar dates and date ranges by canonical `MM-DD` value so
 * "17 Nov 2026", "17 November", "17th November", "17/11/2026", "2026-11-17",
 * "seventeenth of November", and ranges like "14-15 November" / "14–15 November" compare equal.
 */
export function extractCanonicalDateMentions(
  text: string
): Array<{ raw: string; keys: string[] }> {
  const results: Array<{ raw: string; keys: string[] }> = [];
  const coveredSpans: Array<[number, number]> = [];
  const overlaps = (start: number, end: number) =>
    coveredSpans.some(([s, e]) => start < e && end > s);

  const fmtKey = (monthNum: string, day: number) =>
    day >= 1 && day <= 31 ? `${monthNum}-${String(day).padStart(2, '0')}` : null;

  // 1. Day range + Month (e.g. "14-15 November", "14–15 Nov 2026", "14th and 15th November")
  const rangeRe = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:[-–—]|to|and)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_PATTERN_SRC})(?:\\.?\\s+\\d{4})?\\b`,
    'gi'
  );
  let m: RegExpExecArray | null;
  while ((m = rangeRe.exec(text)) !== null) {
    const d1 = Number(m[1]);
    const d2 = Number(m[2]);
    const monthKey = MONTH_NAME_TO_NUM[m[3]!.toLowerCase().replace(/\.$/, '')];
    if (!monthKey || !Number.isFinite(d1) || !Number.isFinite(d2)) continue;
    const keys: string[] = [];
    if (d1 <= d2 && d2 - d1 <= 15) {
      for (let d = d1; d <= d2; d++) {
        const k = fmtKey(monthKey, d);
        if (k) keys.push(k);
      }
    } else {
      const k1 = fmtKey(monthKey, d1);
      const k2 = fmtKey(monthKey, d2);
      if (k1) keys.push(k1);
      if (k2) keys.push(k2);
    }
    if (keys.length > 0) {
      coveredSpans.push([m.index, m.index + m[0].length]);
      results.push({ raw: m[0].trim(), keys });
    }
  }

  // 2. Single Day + Month (e.g. "17 Nov 2026", "17 November", "17th of November")
  const dayMonthRe = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_PATTERN_SRC})(?:\\.?\\s+\\d{4})?\\b`,
    'gi'
  );
  while ((m = dayMonthRe.exec(text)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) continue;
    const day = Number(m[1]);
    const monthKey = MONTH_NAME_TO_NUM[m[2]!.toLowerCase().replace(/\.$/, '')];
    const k = monthKey ? fmtKey(monthKey, day) : null;
    if (k) {
      coveredSpans.push([m.index, m.index + m[0].length]);
      results.push({ raw: m[0].trim(), keys: [k] });
    }
  }

  // 3. Spoken ordinal Day + Month (e.g. "fourteenth of October")
  const ordinalWords = Object.keys(SPOKEN_ORDINAL_DAY_TO_NUM).join('|');
  const spokenOrdRe = new RegExp(
    `\\b(${ordinalWords})\\s+of\\s+(${MONTH_PATTERN_SRC})(?:\\s+\\d{4})?\\b`,
    'gi'
  );
  while ((m = spokenOrdRe.exec(text)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) continue;
    const day = SPOKEN_ORDINAL_DAY_TO_NUM[m[1]!.toLowerCase()];
    const monthKey = MONTH_NAME_TO_NUM[m[2]!.toLowerCase().replace(/\.$/, '')];
    const k = day && monthKey ? fmtKey(monthKey, day) : null;
    if (k) {
      coveredSpans.push([m.index, m.index + m[0].length]);
      results.push({ raw: m[0].trim(), keys: [k] });
    }
  }

  // 4. Month + Day (e.g. "November 17, 2026")
  const monthDayRe = new RegExp(
    `\\b(${MONTH_PATTERN_SRC})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`,
    'gi'
  );
  while ((m = monthDayRe.exec(text)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) continue;
    const monthKey = MONTH_NAME_TO_NUM[m[1]!.toLowerCase().replace(/\.$/, '')];
    const day = Number(m[2]);
    const k = monthKey ? fmtKey(monthKey, day) : null;
    if (k) {
      coveredSpans.push([m.index, m.index + m[0].length]);
      results.push({ raw: m[0].trim(), keys: [k] });
    }
  }

  // 5. UK Numeric Slash Date DD/MM/YYYY or DD/MM/YY (e.g. "17/11/2026")
  const ukSlashRe = /\b([0-3]?\d)\/([01]?\d)\/(?:\d{4}|\d{2})\b/g;
  while ((m = ukSlashRe.exec(text)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) continue;
    const day = Number(m[1]);
    const monthNum = Number(m[2]);
    if (monthNum >= 1 && monthNum <= 12 && day >= 1 && day <= 31) {
      const k = fmtKey(String(monthNum).padStart(2, '0'), day);
      if (k) {
        coveredSpans.push([m.index, m.index + m[0].length]);
        results.push({ raw: m[0].trim(), keys: [k] });
      }
    }
  }

  // 6. ISO Date YYYY-MM-DD
  const isoDateRe = /\b\d{4}-([01]\d)-([0-3]\d)\b/g;
  while ((m = isoDateRe.exec(text)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) continue;
    const monthNum = Number(m[1]);
    const day = Number(m[2]);
    if (monthNum >= 1 && monthNum <= 12 && day >= 1 && day <= 31) {
      const k = fmtKey(String(monthNum).padStart(2, '0'), day);
      if (k) {
        coveredSpans.push([m.index, m.index + m[0].length]);
        results.push({ raw: m[0].trim(), keys: [k] });
      }
    }
  }

  return results;
}

const SPOKEN_HOUR_WORD_TO_NUM: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const SPOKEN_MINUTE_WORD_TO_NUM: Record<string, number> = {
  five: 5,
  ten: 10,
  quarter: 15,
  fifteen: 15,
  twenty: 20,
  'twenty-five': 25,
  half: 30,
};

function extractClockTimesWithOffsets(
  text: string,
  includeOffsetArithmetic: boolean
): Set<string> {
  const baseMinutes: number[] = [];
  const out = new Set<string>();
  const addMin = (totalMin: number) => {
    const wrapped = ((totalMin % 1440) + 1440) % 1440;
    const hh = String(Math.floor(wrapped / 60)).padStart(2, '0');
    const mm = String(wrapped % 60).padStart(2, '0');
    out.add(`${hh}:${mm}`);
    return wrapped;
  };

  // 1. Standard 24h / 12h HH:MM(:SS) timestamps
  const clockRe = /(?<![+-])\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\b/g;
  let m: RegExpExecArray | null;
  while ((m = clockRe.exec(text)) !== null) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    baseMinutes.push(addMin(hh * 60 + mm));
  }

  // 2. Spoken British clock expressions (e.g. "twenty-past eight", "half past nine", "quarter to ten")
  const minWords = Object.keys(SPOKEN_MINUTE_WORD_TO_NUM).join('|');
  const hrWords = Object.keys(SPOKEN_HOUR_WORD_TO_NUM).join('|');
  const spokenClockRe = new RegExp(
    `\\b(${minWords})[-\\s]+(past|to)\\s+(${hrWords}|\\d{1,2})\\b`,
    'gi'
  );
  while ((m = spokenClockRe.exec(text)) !== null) {
    const minVal = SPOKEN_MINUTE_WORD_TO_NUM[m[1]!.toLowerCase()];
    const dir = m[2]!.toLowerCase();
    const rawHr = m[3]!.toLowerCase();
    const hrVal = SPOKEN_HOUR_WORD_TO_NUM[rawHr] ?? Number(rawHr);
    if (!minVal || !Number.isFinite(hrVal) || hrVal < 1 || hrVal > 12) continue;
    const amMin = dir === 'past' ? (hrVal % 12) * 60 + minVal : ((hrVal % 12) * 60 - minVal + 720) % 720;
    const pmMin = amMin + 720;
    baseMinutes.push(addMin(amMin));
    baseMinutes.push(addMin(pmMin));
  }

  if (!includeOffsetArithmetic || baseMinutes.length === 0) {
    return out;
  }

  // 3. Explicit clock-drift or timezone offsets documented in the admitted record (e.g. "+14 minutes" / "+00:14:10" / UTC->BST +1h)
  const offsetsMin = new Set<number>();
  const driftMinRe =
    /(?:[+-]\s*00:(\d{1,2})(?::\d{2})?\b|\b(\d{1,2})[-\s]+minutes?\s+(?:\d+\s+seconds?\s+)?(?:fast|slow|ahead|behind|drift|offset)\b|\bclock\s+drift\b[^.?!]{0,60}?\b(\d{1,2})[-\s]+minutes?\b)/gi;
  while ((m = driftMinRe.exec(text)) !== null) {
    const val = Number(m[1] || m[2] || m[3]);
    if (Number.isFinite(val) && val > 0 && val <= 120) {
      offsetsMin.add(val);
    }
  }
  if (
    /\b(?:utc|bst)\b/i.test(text) ||
    /[+-]01:?00\b/.test(text) ||
    (/\b23:00(?::00)?\b/.test(text) && /\b00:00\b/.test(text))
  ) {
    offsetsMin.add(60);
  }

  for (const base of baseMinutes) {
    for (const off of offsetsMin) {
      addMin(base + off);
      addMin(base - off);
    }
  }

  return out;
}

function normalizeMonetaryToken(raw: string): string | null {
  const s = raw.toLowerCase().replace(/,/g, '').replace(/\s+/g, ' ').trim();
  const mPound = s.match(
    /^£\s*(\d+(?:\.\d+)?)\s*(m|million|bn|billion|k|thousand)?$/i
  );
  if (mPound) {
    const num = Number(mPound[1]);
    const unit = (mPound[2] || '').toLowerCase();
    if (!Number.isFinite(num)) return null;
    if (unit === 'm' || unit === 'million') return `gbp:${Math.round(num * 1_000_000)}`;
    if (unit === 'bn' || unit === 'billion') return `gbp:${Math.round(num * 1_000_000_000)}`;
    if (unit === 'k' || unit === 'thousand') return `gbp:${Math.round(num * 1_000)}`;
    return `gbp:${Math.round(num * 100) / 100}`;
  }
  const mWords = s.match(
    /^(\d+(?:\.\d+)?)\s*(million|billion|thousand)?\s*pounds(?:\s+sterling)?$/i
  );
  if (mWords) {
    const num = Number(mWords[1]);
    const unit = (mWords[2] || '').toLowerCase();
    if (!Number.isFinite(num)) return null;
    if (unit === 'million') return `gbp:${Math.round(num * 1_000_000)}`;
    if (unit === 'billion') return `gbp:${Math.round(num * 1_000_000_000)}`;
    if (unit === 'thousand') return `gbp:${Math.round(num * 1_000)}`;
    return `gbp:${Math.round(num * 100) / 100}`;
  }
  return null;
}

function extractNormalizedMonetarySet(text: string): Array<{ raw: string; canonical: string }> {
  const re =
    /£\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:m|million|bn|billion|k|thousand)\b)?|\b\d[\d,]*(?:\.\d+)?\s*(?:million\s+|billion\s+|thousand\s+)?pounds(?:\s+sterling)?\b/gi;
  const out: Array<{ raw: string; canonical: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const canon = normalizeMonetaryToken(m[0]);
    if (canon) out.push({ raw: m[0].trim(), canonical: canon });
  }
  return out;
}

function buildProvedRecordCorpus(casePublic: CasePublic): {
  admittedDocs: EvidenceItemPublic[];
  unadmittedDocs: EvidenceItemPublic[];
  swornTurns: CasePublic['courtTranscript'];
  provedTextLower: string;
  provedWordsSet: Set<string>;
  provedMonetarySet: Set<string>;
  provedDateKeysSet: Set<string>;
  provedTimesSet: Set<string>;
  unadmittedOnlyTimesSet: Set<string>;
} {
  const usedInOpenCourt = collectUsedInOpenCourtEvidenceIds(casePublic);
  // CRITICAL (A1): Filter strictly by `isDossierItemVisibleToOpposingCounsel` so private Defence
  // pre-trial interviews (INT-*) are physically excluded from markers, prompts, and violation strings!
  const visibleDossier = casePublic.dossier.filter((d) =>
    isDossierItemVisibleToOpposingCounsel(d, usedInOpenCourt)
  );
  const admittedDocs = casePublic.dossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const admittedIdsSet = new Set(admittedDocs.map((d) => d.evidenceId.toUpperCase()));
  const unadmittedDocs = visibleDossier.filter(
    (d) => !admittedIdsSet.has(d.evidenceId.toUpperCase())
  );
  const swornTurns = casePublic.courtTranscript.filter(
    (u) => !u.struckFromRecord && !u.isAdvocacyOnly
  );

  const alwaysKnownNames = casePublic.cast
    .filter(
      (m) =>
        m.courtRole === 'CLIENT_ACCUSED' ||
        m.courtRole === 'PRESIDING_JUDGE' ||
        m.courtRole === 'OPPOSING_COUNSEL'
    )
    .map((m) => `${m.fullName} ${m.titleOrOccupation}`);

  const rawProved = [
    casePublic.caseTitle || '',
    casePublic.indictmentCharge || '',
    casePublic.incidentDate || '',
    casePublic.jurisdictionName || '',
    casePublic.courtDivision || '',
    casePublic.locationSummary || '',
    ...(casePublic.statutoryElementsToProve || []),
    ...alwaysKnownNames,
    'High Court of Assize New Albion Assize Code Crown Counsel Defence Counsel My Lord My Lady Your Lordship Your Ladyship Not Guilty',
    ...admittedDocs.map(
      (d) =>
        `${d.evidenceId} ${d.title} ${d.sourceAttribution} ${d.documentDate} ${d.provenanceSummary} ${d.summary} ${d.pages.map((p) => `${p.heading || ''} ${p.body}`).join(' ')}`
    ),
    ...swornTurns.map((u) => `${u.speakerName}: ${u.text}`),
  ].join('\n');

  const provedTextLower = rawProved.toLowerCase();
  const provedWordsSet = new Set(provedTextLower.match(/\b[a-z0-9]{3,}\b/g) || []);
  const provedMonetarySet = new Set(
    extractNormalizedMonetarySet(rawProved).map((x) => x.canonical)
  );
  const provedDateKeysSet = new Set<string>();
  for (const dm of extractCanonicalDateMentions(rawProved)) {
    for (const k of dm.keys) provedDateKeysSet.add(k);
  }

  const provedTimesSet = extractClockTimesWithOffsets(rawProved, true);
  const unadmittedRawText = unadmittedDocs
    .map(
      (d) =>
        `${d.title} ${d.documentDate} ${d.summary} ${d.pages.map((p) => `${p.heading || ''} ${p.body}`).join(' ')}`
    )
    .join('\n');
  const unadmittedOnlyTimesSet = new Set<string>();
  for (const tm of extractClockTimesWithOffsets(unadmittedRawText, false)) {
    if (!provedTimesSet.has(tm)) {
      unadmittedOnlyTimesSet.add(tm);
    }
  }

  return {
    admittedDocs,
    unadmittedDocs,
    swornTurns,
    provedTextLower,
    provedWordsSet,
    provedMonetarySet,
    provedDateKeysSet,
    provedTimesSet,
    unadmittedOnlyTimesSet,
  };
}

/**
 * Review Point 5, A1 & A2: Case-agnostic extraction of unadmitted exhibit IDs, distinctive proper names,
 * quoted alphanumeric codes, distinctive 3-word quotes/phrases, and sworn third-party culpable admissions:
 * - Reads ONLY documents passing `isDossierItemVisibleToOpposingCounsel` (never private INT-* interviews).
 * - NEVER bans a single ordinary English word from an unadmitted title.
 */
export function collectForbiddenUnadmittedMarkers(casePublic: CasePublic): {
  unadmittedIds: string[];
  forbiddenTopicPhrases: Array<{ phrase: string; sourceEvidenceId: string }>;
  unadmittedThreeWordPhrases: Array<{ phrase: string; sourceEvidenceId: string }>;
  witnessesWithSwornThirdPartyDeviceOrActAdmissions: string[];
} {
  const { unadmittedDocs, swornTurns, provedTextLower, provedWordsSet } =
    buildProvedRecordCorpus(casePublic);
  const candidatePhrases: Array<{ phrase: string; sourceEvidenceId: string }> = [];
  const threeWordCandidates: Array<{ phrase: string; sourceEvidenceId: string }> = [];

  const NON_ENTITY_BOUNDARY_WORDS = new Set([
    'tell',
    'ask',
    'call',
    'send',
    'wire',
    'leave',
    'meet',
    'keep',
    'check',
    'show',
    'dear',
    'from',
    'subject',
    'date',
    'time',
    'total',
    'page',
    'item',
    'booking',
  ]);
  const HONORIFIC_PREFIXES = new Set([
    'mr',
    'mrs',
    'ms',
    'dr',
    'prof',
    'sir',
    'lord',
    'lady',
    'inspector',
    'sgt',
    'sister',
    'nurse',
  ]);

  for (const doc of unadmittedDocs) {
    // CRITICAL (Item 1): Inspect each field and line separately — NEVER concatenate across
    // separate fields, headings, or line breaks.
    const separateFieldSegments = [
      doc.title,
      doc.sourceAttribution,
      doc.summary,
      ...doc.pages.flatMap((p) => [p.heading || '', p.body]),
    ];

    for (const rawField of separateFieldSegments) {
      if (!rawField) continue;
      for (const singleLine of rawField.split(/[\r\n]+/)) {
        const line = singleLine.trim();
        if (!line) continue;

        // 1. Multi-word distinctive proper-noun entities within a single line (horizontal spaces only):
        //    Extracts 2- to 4-word proper-noun sub-spans (e.g. "Lantern Club" out of
        //    "Itemised Lantern Club Private Dining Bill", "Marcus Hoyle" out of "Tell Marcus Hoyle",
        //    "Nurse Gable", "Kingsway Depot") while keeping single ordinary words allowed.
        const properRunRe =
          /\b(?:(?:Mr|Mrs|Ms|Dr|Prof|Sir|Lord|Lady|Inspector|Sgt|Sister|Nurse)\.?[ \t]+[A-Z][a-z]{2,}(?:[ \t]+[A-Z][a-z]{2,})*|[A-Z][a-z]{2,}(?:[ \t]+[A-Z][a-z]{2,})+)\b/g;
        const properRuns = line.match(properRunRe) || [];
        for (const rawRun of properRuns) {
          const runWords = rawRun.trim().split(/[ \t]+/);
          const maxWin = Math.min(4, runWords.length);
          for (let winLen = 2; winLen <= maxWin; winLen++) {
            for (let start = 0; start + winLen <= runWords.length; start++) {
              const subWords = runWords.slice(start, start + winLen);
              const lowerWords = subWords.map((w) => w.replace(/\.$/, '').toLowerCase());
              const firstLw = lowerWords[0]!;
              const lastLw = lowerWords[lowerWords.length - 1]!;

              if (
                !HONORIFIC_PREFIXES.has(firstLw) &&
                (GENERIC_TITLE_CASE_LEADING_WORDS.has(firstLw) ||
                  GENERIC_DOC_TITLE_STOPWORDS.has(firstLw) ||
                  COMMON_ENGLISH_STOPWORDS.has(firstLw) ||
                  NON_ENTITY_BOUNDARY_WORDS.has(firstLw))
              ) {
                continue;
              }
              if (
                GENERIC_TITLE_CASE_LEADING_WORDS.has(lastLw) ||
                GENERIC_DOC_TITLE_STOPWORDS.has(lastLw) ||
                COMMON_ENGLISH_STOPWORDS.has(lastLw) ||
                NON_ENTITY_BOUNDARY_WORDS.has(lastLw)
              ) {
                continue;
              }

              const hasDistinctiveNovelProperToken = lowerWords.some(
                (lw) =>
                  lw.length >= 4 &&
                  !HONORIFIC_PREFIXES.has(lw) &&
                  !GENERIC_DOC_TITLE_STOPWORDS.has(lw) &&
                  !GENERIC_TITLE_CASE_LEADING_WORDS.has(lw) &&
                  !COMMON_ENGLISH_STOPWORDS.has(lw) &&
                  !NON_ENTITY_BOUNDARY_WORDS.has(lw) &&
                  !provedWordsSet.has(lw)
              );
              if (!hasDistinctiveNovelProperToken) {
                continue;
              }

              const phrase = subWords.join(' ');
              const lower = phrase.toLowerCase();
              if (!provedTextLower.includes(lower)) {
                candidatePhrases.push({ phrase, sourceEvidenceId: doc.evidenceId });
              }
            }
          }
        }

        // 2. Quoted numeric/alphanumeric codes inside unadmitted documents (e.g. "142", '142')
        const quotedCodes = line.match(/["']([A-Za-z0-9#-]{2,12})["']/g) || [];
        for (const qc of quotedCodes) {
          const inner = qc.slice(1, -1);
          if (!/\d/.test(inner)) continue;
          const qcl = qc.toLowerCase();
          if (!provedTextLower.includes(qcl)) {
            candidatePhrases.push({ phrase: qc, sourceEvidenceId: doc.evidenceId });
          }
        }
      }
    }

    // 3. Distinctive 3- and 4-word content phrases/quotes within individual unadmitted clauses
    //    (never joining summary to page bodies or crossing sentence/line boundaries)
    const proseFields = [doc.summary, ...doc.pages.map((p) => p.body)];
    for (const pf of proseFields) {
      if (!pf) continue;
      for (const rawClause of pf.split(/[.!?;:\r\n]+/)) {
        const cleanedClause = rawClause
          .toLowerCase()
          .replace(/[^a-z0-9£\s]+/g, ' ');
        const tokens = cleanedClause.split(/\s+/).filter((t) => t.length >= 2);
        for (const spanLen of [3, 4] as const) {
          for (let i = 0; i + spanLen <= tokens.length; i++) {
            const spanTokens = tokens.slice(i, i + spanLen);
            const contentTokens = spanTokens.filter(
              (w) =>
                w.length >= 4 &&
                !COMMON_ENGLISH_STOPWORDS.has(w) &&
                !GENERIC_DOC_TITLE_STOPWORDS.has(w) &&
                !/^\d+$/.test(w)
            );
            if (contentTokens.length < 2) continue;
            const novelContentCount = contentTokens.filter((w) => !provedWordsSet.has(w)).length;
            if (spanLen === 4) {
              // Only emit 4-word windows when intermediary stopwords bridged two novel content words
              if (novelContentCount < 2) continue;
            } else if (
              novelContentCount < 2 &&
              !(contentTokens.length === 3 && novelContentCount >= 1)
            ) {
              continue;
            }
            const phrase = spanTokens.join(' ');
            if (!provedTextLower.includes(phrase)) {
              threeWordCandidates.push({ phrase, sourceEvidenceId: doc.evidenceId });
            }
          }
        }
      }
    }
  }

  const dedupeList = (arr: Array<{ phrase: string; sourceEvidenceId: string }>) => {
    const seen = new Set<string>();
    const out: Array<{ phrase: string; sourceEvidenceId: string }> = [];
    for (const item of arr) {
      const k = item.phrase.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(item);
    }
    return out;
  };

  // Detect genuine non-accused culpable / unauthorized-access sworn admissions (excluding emergency/routine calls like "I called the fire brigade")
  const accusedIds = new Set(
    casePublic.cast
      .filter((m) => m.courtRole === 'CLIENT_ACCUSED')
      .map((m) => m.characterId)
  );
  const emergencyOrRoutineObjectRe =
    /\b(?:fire\s+brigade|ambulance|police|constabulary|constable|inspector|emergency|999|911|doctor|hospital|security|porter|help|taxi|cab)\b/i;

  const witnessesWithAdmissions = new Set<string>();
  for (const u of swornTurns) {
    if (
      u.speakerRole === 'PLAYER_COUNSEL' ||
      u.speakerRole === 'OPPOSING_COUNSEL' ||
      u.speakerRole === 'PRESIDING_JUDGE' ||
      u.speakerRole === 'REFEREE_CLERK' ||
      accusedIds.has(u.speakerId)
    ) {
      continue;
    }
    const sentences = u.text.split(/(?<=[.!?])\s+/);
    for (const sent of sentences) {
      if (emergencyOrRoutineObjectRe.test(sent)) continue;
      const hasUnauthorizedCulpableAdmission =
        /\bI\s+(?:did\s+|myself\s+)?(?:unlock(?:ed)?|entered\s+the\s+(?:passcode|code|pin)|forged|falsified|substituted|stole|deleted|altered|tampered)\b/i.test(
          sent
        ) ||
        (/\bI\s+(?:did\s+|myself\s+)?(?:open(?:ed)?|access(?:ed)?|used|took|rang|telephoned)\b/i.test(
          sent
        ) &&
          /\b(?:without\s+(?:her|his|their|any)?\s*(?:authority|authorisation|permission|knowledge|instruction)|passcode|compliance\s+preview|sealed\s+(?:tender|price|figure|submission)|confidential)\b/i.test(
            u.text
          ));
      if (hasUnauthorizedCulpableAdmission) {
        witnessesWithAdmissions.add(u.speakerName);
      }
    }
  }

  return {
    unadmittedIds: unadmittedDocs.map((d) => d.evidenceId),
    forbiddenTopicPhrases: dedupeList(candidatePhrases),
    unadmittedThreeWordPhrases: dedupeList(threeWordCandidates),
    witnessesWithSwornThirdPartyDeviceOrActAdmissions: [...witnessesWithAdmissions],
  };
}

export interface OpposingClosingValidationResult {
  valid: boolean;
  hardValid: boolean;
  violations: string[];
  hardViolations: string[];
  softTimeViolations: string[];
  failedRules: string[];
}

/**
 * Review Point 5, A1 & A2: Case-agnostic programmatic audit of an Opposing Closing Speech:
 * - Zero single ordinary words ever banned.
 * - Compares calendar dates by canonical `MM-DD` value (including abbreviations, UK numeric slash dates, ordinals, and ranges).
 * - Accepts clock-drift/timezone-adjusted timestamps proved on the admitted record; treats timestamps from unadmitted
 *   documents as hard failures while allowing non-leaked unrecorded timestamps at most one rewrite without forcing stock fallback.
 */
export function validateOpposingClosingAgainstRecord(
  speech: string,
  casePublic: CasePublic
): OpposingClosingValidationResult {
  const hardViolations: string[] = [];
  const softTimeViolations: string[] = [];
  const failedRuleSet = new Set<string>();

  const addHard = (rule: string, msg: string) => {
    failedRuleSet.add(rule);
    if (!hardViolations.includes(msg)) hardViolations.push(msg);
  };
  const addSoftTime = (msg: string) => {
    failedRuleSet.add('UNRECORDED_TIME');
    if (!softTimeViolations.includes(msg)) softTimeViolations.push(msg);
  };

  if (!isStructurallyCompleteProse(speech)) {
    addHard(
      'INCOMPLETE_PROSE',
      'Speech ended mid-word or mid-sentence without terminal punctuation.'
    );
  }

  const {
    admittedDocs,
    unadmittedDocs,
    swornTurns,
    provedMonetarySet,
    provedDateKeysSet,
    provedTimesSet,
    unadmittedOnlyTimesSet,
  } = buildProvedRecordCorpus(casePublic);
  const admittedIdsSet = new Set(admittedDocs.map((d) => d.evidenceId.toUpperCase()));
  const visibleUnadmittedById = new Map(
    unadmittedDocs.map((d) => [d.evidenceId.toUpperCase(), d])
  );
  const markers = collectForbiddenUnadmittedMarkers(casePublic);

  // 1. Explicit exhibit references (DOC-xxx / INT-xxx / EX-xxx) not in admittedIdsSet
  const citedIds = speech.match(/\b(?:DOC|INT|EX)-\d+\b/gi) || [];
  const seenCitedIds = new Set<string>();
  for (const cid of citedIds) {
    const upper = cid.toUpperCase();
    if (seenCitedIds.has(upper) || admittedIdsSet.has(upper)) continue;
    seenCitedIds.add(upper);
    const visibleDoc = visibleUnadmittedById.get(upper);
    if (visibleDoc) {
      addHard(
        'UNADMITTED_EXHIBIT_ID',
        `Referenced unadmitted exhibit ID "${visibleDoc.evidenceId}" ("${visibleDoc.title}").`
      );
    } else {
      // Never inspect or quote private non-visible INT-* files!
      addHard(
        'UNADMITTED_EXHIBIT_ID',
        `Referenced exhibit ID "${upper}", which is not in the admitted record.`
      );
    }
  }
  for (const badId of markers.unadmittedIds) {
    const upper = badId.toUpperCase();
    if (seenCitedIds.has(upper)) continue;
    const escaped = badId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(speech)) {
      seenCitedIds.add(upper);
      const visibleDoc = visibleUnadmittedById.get(upper);
      addHard(
        'UNADMITTED_EXHIBIT_ID',
        visibleDoc
          ? `Referenced unadmitted exhibit ID "${visibleDoc.evidenceId}" ("${visibleDoc.title}").`
          : `Referenced unadmitted exhibit ID "${badId}".`
      );
    }
  }

  // 2. Monetary sums in speech must exist in provedMonetarySet
  for (const money of extractNormalizedMonetarySet(speech)) {
    if (!provedMonetarySet.has(money.canonical)) {
      addHard(
        'UNADMITTED_MONETARY_SUM',
        `Cited monetary figure "${money.raw}", which does not appear in any admitted exhibit or sworn testimony.`
      );
    }
  }

  // 3. Specific calendar dates compared by canonical MM-DD value
  for (const dm of extractCanonicalDateMentions(speech)) {
    if (!dm.keys.every((k) => provedDateKeysSet.has(k))) {
      addHard(
        'UNADMITTED_DATE',
        `Cited date "${dm.raw}", which is absent from admitted exhibits and sworn testimony.`
      );
    }
  }

  // 4. 24h clock timestamps: hard-reject timestamps from unadmitted docs; soft-warn on other unrecorded times
  const speechTimes = speech.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/g) || [];
  for (const tm of speechTimes) {
    if (provedTimesSet.has(tm)) continue;
    if (unadmittedOnlyTimesSet.has(tm)) {
      addHard(
        'UNADMITTED_DOCUMENT_TIME',
        `Cited unadmitted timestamp "${tm}", which appears only in unadmitted material outside the Court Record.`
      );
    } else {
      addSoftTime(
        `Cited unrecorded timestamp "${tm}", which does not appear verbatim in admitted exhibits or sworn testimony.`
      );
    }
  }

  // 5. Unadmitted distinctive proper names, quoted alphanumeric codes, and distinctive 3-word content phrases
  const lowerSpeech = speech.toLowerCase();
  const normalizedSpeechWords = lowerSpeech.replace(/[^a-z0-9£\s]+/g, ' ').replace(/\s+/g, ' ');

  for (const fp of markers.forbiddenTopicPhrases) {
    const target = fp.phrase.toLowerCase();
    if (lowerSpeech.includes(target)) {
      addHard(
        'UNADMITTED_PROPER_NAME_OR_CODE',
        `Mentioned unadmitted material "${fp.phrase}" (from unadmitted ${fp.sourceEvidenceId}), which is not in the admitted record or sworn testimony.`
      );
    }
  }

  for (const tri of markers.unadmittedThreeWordPhrases) {
    if (normalizedSpeechWords.includes(tri.phrase)) {
      addHard(
        'UNADMITTED_CONTENT_QUOTE',
        `Quoted or paraphrased unadmitted content "${tri.phrase}" (from unadmitted ${tri.sourceEvidenceId}).`
      );
      break;
    }
  }

  // 6. Transcript audit of claims about what the other side ("my learned friend" / "the defence" / "counsel") did or didn't say/suggest
  const otherSideTurns = casePublic.courtTranscript.filter(
    (u) => !u.struckFromRecord && u.speakerRole === 'PLAYER_COUNSEL'
  );
  const otherSideCorpusLower = otherSideTurns.map((u) => u.text.toLowerCase()).join('\n');

  const nonAccusedSurnames = casePublic.cast
    .filter(
      (m) =>
        m.courtRole !== 'CLIENT_ACCUSED' &&
        m.courtRole !== 'PRESIDING_JUDGE' &&
        m.courtRole !== 'OPPOSING_COUNSEL' &&
        m.courtRole !== 'REFEREE_CLERK'
    )
    .map((m) => {
      const parts = m.fullName.replace(/,/g, '').trim().split(/\s+/);
      return (parts[parts.length - 1] || '').toLowerCase();
    })
    .filter((s) => s.length >= 3);

  const sentences = speech.split(/(?<=[.!?])\s+/);
  for (const sent of sentences) {
    const isNoAlternativePersonClaim =
      /\b(?:my\s+learned\s+friend|the\s+defen[cs]e|defen[cs]e\s+counsel|the\s+crown|the\s+prosecution|opposing\s+counsel|counsel)\b[^.?!]*?\b(?:has|have|had|did)\s+(?:not|never)\s+(?:suggested?|named?|identif(?:y|ied)|pointed?\s+to|put(?:\s+forward)?|alleged?|contended?|offered?|adduced?)\b[^.?!]*?\b(?:anyone\s+other\s+than|any\s+person\s+other\s+than|someone\s+other\s+than|anyone\s+else|any\s+other\s+(?:person|individual|officer|operator|witness|member|staff|holder|user)|no\s+one|nobody)\b/i.test(
        sent
      ) ||
      /\b(?:my\s+learned\s+friend|the\s+defen[cs]e|defen[cs]e\s+counsel|counsel)\s+(?:has|have|had)\s+(?:not\s+)?(?:named|identified|suggested|pointed\s+to|put\s+forward)\s+(?:no\s+one|nobody|no\s+other\s+(?:person|individual|officer|operator|witness))\b/i.test(
        sent
      ) ||
      /\b(?:no\s+one|nobody|no\s+other\s+(?:person|individual|officer|operator|witness))\s+(?:other\s+than\s+[^.?!]{2,45}\s+)?(?:has\s+been|was)\s+(?:suggested|named|identified|put\s+forward)\b/i.test(
        sent
      );

    if (isNoAlternativePersonClaim) {
      const claimTopicWords = (sent.toLowerCase().match(/\b[a-z]{4,}\b/g) || []).filter(
        (w) => !COMMON_ENGLISH_STOPWORDS.has(w)
      );

      const otherSideNamedThirdPartyOnTopic = otherSideTurns.some((t) => {
        const tl = t.text.toLowerCase();
        const mentionsThirdParty =
          nonAccusedSurnames.some((sn) => tl.includes(sn)) ||
          /\banother\s+(?:individual|person|officer|member|employee|operator)\b/.test(tl);
        if (!mentionsThirdParty) return false;
        if (claimTopicWords.length === 0) return true;
        return claimTopicWords.some((tw) => tl.includes(tw));
      });

      const swornThirdPartyAdmissionMatches =
        markers.witnessesWithSwornThirdPartyDeviceOrActAdmissions.length > 0 &&
        (claimTopicWords.length === 0 ||
          swornTurns.some((t) => {
            if (!markers.witnessesWithSwornThirdPartyDeviceOrActAdmissions.includes(t.speakerName)) {
              return false;
            }
            const tl = t.text.toLowerCase();
            return claimTopicWords.some((tw) => tl.includes(tw));
          }));

      if (otherSideNamedThirdPartyOnTopic || swornThirdPartyAdmissionMatches) {
        const namedPersons = Array.from(
          new Set([
            ...markers.witnessesWithSwornThirdPartyDeviceOrActAdmissions,
            ...casePublic.cast
              .filter(
                (m) =>
                  m.courtRole !== 'CLIENT_ACCUSED' &&
                  m.courtRole !== 'PRESIDING_JUDGE' &&
                  m.courtRole !== 'OPPOSING_COUNSEL' &&
                  m.courtRole !== 'REFEREE_CLERK' &&
                  otherSideTurns.some((t) => {
                    const last = (m.fullName.trim().split(/\s+/).pop() || '').toLowerCase();
                    return last.length >= 3 && t.text.toLowerCase().includes(last);
                  })
              )
              .map((m) => m.fullName),
          ])
        );
        const detailSuffix =
          namedPersons.length > 0 ? ` (record explicitly involves ${namedPersons.join(', ')})` : '';
        addHard(
          'FALSE_TRANSCRIPT_CLAIM',
          `Falsely claimed opposing counsel did not suggest or identify another person ("${sent.trim()}"), contradicting the courtroom transcript${detailSuffix}.`
        );
      }
      continue;
    }

    const deniedTopicMatch = sent.match(
      /\b(?:my\s+learned\s+friend|the\s+defen[cs]e|defen[cs]e\s+counsel|the\s+crown|the\s+prosecution|counsel)\s+(?:has|have|had|did)\s+(?:not|never)\s+(?:challenged?|disputed?|questioned?|contested?|addressed?)\s+([^.?!]{6,140})/i
    );
    if (deniedTopicMatch && otherSideCorpusLower) {
      const targetWords = (deniedTopicMatch[1]!.toLowerCase().match(/\b[a-z]{5,}\b/g) || []).filter(
        (w) => !COMMON_ENGLISH_STOPWORDS.has(w)
      );
      const matchedInOtherSide = targetWords.filter((w) => otherSideCorpusLower.includes(w));
      if (targetWords.length >= 2 && matchedInOtherSide.length >= Math.ceil(targetWords.length * 0.6)) {
        addHard(
          'FALSE_TRANSCRIPT_CLAIM',
          `Falsely claimed opposing counsel never challenged or addressed "${deniedTopicMatch[1]!.trim()}", which was addressed on the transcript.`
        );
      }
    }
  }

  const violations = [...hardViolations, ...softTimeViolations];
  return {
    valid: violations.length === 0,
    hardValid: hardViolations.length === 0,
    violations,
    hardViolations,
    softTimeViolations,
    failedRules: [...failedRuleSet],
  };
}

function buildSafeAdmittedOnlyFallbackClosing(
  casePublic: CasePublic,
  proj: ReturnType<typeof buildOpposingCounselProjection>
): string {
  const addr = getJudicialFormsOfAddress(proj.presidingJudgeName);
  const honorific = addr.directVocative;
  const referential = addr.referential;
  const admitted = proj.disclosedDossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const swornTurns = casePublic.courtTranscript.filter(
    (u) => !u.struckFromRecord && !u.isAdvocacyOnly
  );
  const witnessNames = Array.from(
    new Set(
      swornTurns
        .filter(
          (u) =>
            u.speakerRole !== 'PLAYER_COUNSEL' &&
            u.speakerRole !== 'OPPOSING_COUNSEL' &&
            u.speakerRole !== 'PRESIDING_JUDGE' &&
            u.speakerRole !== 'REFEREE_CLERK'
        )
        .map((u) => u.speakerName)
    )
  );

  const sideName = proj.opposingRole === 'PROSECUTION' ? 'the Crown' : 'the Defence';
  const verdictAsked = proj.opposingRole === 'PROSECUTION' ? 'Guilty' : 'Not Guilty';
  const exhibitClause =
    admitted.length > 0
      ? `the admitted documentary exhibits (${admitted.map((a) => `${a.evidenceId}, "${a.title}"`).join('; ')})`
      : 'the absence of formal documentary exhibits on the closed record';
  const witnessClause =
    witnessNames.length > 0
      ? `together with the sworn testimony heard from ${witnessNames.join(' and ')}`
      : 'weighed strictly against the statutory burden of proof';

  return cleanAdvocacySpeech(
    `May it please ${honorific}. Addressing the Court strictly upon the closed record under Assize Code § 2 and § 5, ${sideName} relies upon ${exhibitClause}, ${witnessClause}. Every unproved matter outside the admitted record must be set aside, and each element of ${proj.indictmentCharge} must be judged solely on what has been proved in open court. Upon a careful assessment of that admitted evidence as a whole, ${sideName} respectfully invites ${referential} to return a verdict of ${verdictAsked}.`,
    proj.presidingJudgeName
  );
}

/**
 * Independent Opposing Closing Speech (#1, #10, #12, #14, #40, Review Point 5, A1, A2 & A3):
 * - Synthesizes ONLY Admitted Exhibits + complete non-struck Sworn Testimony.
 * - Excludes pre-trial `counselBrief`, Opening Speeches, and private `INT-*` interviews.
 * - Re-validates after EVERY rewrite; allows at most one rewrite for an unrecorded non-leaked timestamp
 *   without forcing the stock closing; logs exact failed rules whenever the stock closing is used.
 */
export async function generateOpposingClosingSpeech(
  casePublic: CasePublic,
  brief: OpposingCounselPrivateBrief,
  engine?: VoiceReasoningEngine | string | null
): Promise<string> {
  const proj = buildOpposingCounselProjection(casePublic, brief);
  const addr = getJudicialFormsOfAddress(proj.presidingJudgeName);
  const honorific = addr.directVocative;

  const admitted = proj.disclosedDossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const markers = collectForbiddenUnadmittedMarkers(casePublic);
  const nonStruckTranscript = casePublic.courtTranscript.filter((u) => !u.struckFromRecord);
  const swornTestimonyTurns = nonStruckTranscript.filter((u) => !u.isAdvocacyOnly);
  const hasOpponentSpokenClosing = Boolean(casePublic.playerClosingTranscript?.trim());

  const strictClosingPayload = {
    caseTitle: proj.caseTitle,
    jurisdictionName: proj.jurisdictionName,
    courtDivision: proj.courtDivision,
    presidingJudgeName: proj.presidingJudgeName,
    indictmentCharge: proj.indictmentCharge,
    statutoryElementsToProve: proj.statutoryElementsToProve,
    incidentDate: proj.incidentDate,
    opposingRole: proj.opposingRole,
    admittedExhibitsOnly: admitted,
    swornTestimonyRecordComplete: swornTestimonyTurns.map((u) => ({
      seq: u.sequenceNumber,
      stage: u.stage,
      speakerName: u.speakerName,
      speakerRole: u.speakerRole,
      referencedExhibits: u.referencedEvidenceIds,
      text: u.text,
    })),
    ...(proj.earlierCourtRecordSummary
      ? { earlierCourtRecordSummary: proj.earlierCourtRecordSummary }
      : {}),
    ...(hasOpponentSpokenClosing
      ? { opponentClosingSpeechDelivered: casePublic.playerClosingTranscript }
      : {}),
  };

  const forbiddenSummary = [
    markers.unadmittedIds.length > 0
      ? `Unadmitted exhibit IDs (STRICTLY FORBIDDEN — never cite or refer to them): ${markers.unadmittedIds.join(', ')}.`
      : '',
    markers.forbiddenTopicPhrases.length > 0
      ? `Unadmitted proper names and codes absent from admitted evidence (STRICTLY FORBIDDEN — do NOT mention at all): ${markers.forbiddenTopicPhrases
          .slice(0, 24)
          .map((f) => `"${f.phrase}"`)
          .join(', ')}.`
      : '',
    `TRANSCRIPT ACCURACY RULE: Never claim opposing counsel ("my learned friend" / "the defence" / "the Crown") failed to suggest, name, or challenge something if they put it in cross-examination or if a witness addressed it in swornTestimonyRecordComplete.`,
  ]
    .filter(Boolean)
    .join('\n');

  const sysPrompt = [
    `You are ${brief.fullName}, ${proj.opposingRole} Counsel (${brief.advocacyStyle}) delivering your final spoken Closing Speech before ${proj.presidingJudgeName} (address strictly as "${honorific}" or "${addr.referential}", bench trial sitting WITHOUT a jury) in the High Court of Assize of New Albion.`,
    `HARD EVIDENTIARY BOUNDARIES (Assize Code § 2 & § 5):`,
    `1. You may ONLY cite names, figures, dates, times, and facts present in admittedExhibitsOnly (${admitted.map((a) => `${a.evidenceId}: "${a.title}"`).join('; ') || 'NONE ADMITTED'}) and swornTestimonyRecordComplete.`,
    `2. NEVER mention any unadmitted document, figure, date, timestamp, or quotation outside admittedExhibitsOnly and swornTestimonyRecordComplete.`,
    forbiddenSummary,
    hasOpponentSpokenClosing
      ? `3. Respond directly to your opponent's delivered closing speech and challenge their weakest inferential leaps strictly on the admitted record.`
      : `3. As Crown Counsel addressing the Bench first before the Defence's final reply, marshal the Admitted Exhibits and sworn testimony candidly and persuasively against each statutory element, confronting any difficult witness admissions head-on rather than pretending they did not happen.`,
    `4. Deliver 3 tight, complete paragraphs of authentic British courtroom advocacy concluding with a clear submission asking ${honorific} to return ${proj.opposingRole === 'PROSECUTION' ? 'GUILTY' : 'NOT GUILTY'}. Output ONLY spoken words (no jury references, no asterisks/stage directions) and finish your final sentence completely.`,
  ].join('\n');

  const userPayload = JSON.stringify(strictClosingPayload);

  const generateDraft = async (extraInstruction?: string): Promise<string | null> => {
    const effectiveSys = extraInstruction
      ? `${sysPrompt}\n\nMANDATORY CORRECTION ON REWRITE:\n${extraInstruction}`
      : sysPrompt;

    if (shouldUseClaudeTextReasoning(engine)) {
      const out = await callClaudeNonJudgeText({
        caseId: casePublic.caseId,
        operation: extraInstruction ? 'opposing_closing_speech_repair' : 'opposing_closing_speech',
        systemPrompt: effectiveSys,
        userPrompt: userPayload,
        maxTokens: 2400,
      });
      if (out) return cleanAdvocacySpeech(out, proj.presidingJudgeName);
    }

    const openAiOut = await completeOpenAiProseWithRecovery({
      caseId: casePublic.caseId,
      operation: extraInstruction ? 'opposing_closing_speech_repair' : 'opposing_closing_speech',
      systemPrompt: effectiveSys,
      userPrompt: userPayload,
      maxTokens: 2400,
      temperature: 0.5,
    });
    return openAiOut ? cleanAdvocacySpeech(openAiOut, proj.presidingJudgeName) : null;
  };

  let currentDraft = await generateDraft();
  let lastCheck: OpposingClosingValidationResult | null = null;

  for (let rewriteAttempt = 0; rewriteAttempt < 2 && currentDraft; rewriteAttempt++) {
    const check = validateOpposingClosingAgainstRecord(currentDraft, casePublic);
    lastCheck = check;
    if (check.valid) {
      return currentDraft;
    }
    // A2: A non-leaked unrecorded timestamp may trigger ONE rewrite (rewriteAttempt === 0),
    // and if after that single rewrite zero hard violations exist, accept the speech rather than forcing stock closing!
    if (rewriteAttempt >= 1 && check.hardValid) {
      return currentDraft;
    }
    currentDraft = await generateDraft(
      `Your previous draft violated closed-record verification:\n- ${check.violations.join('\n- ')}\nRewrite the entire Closing Speech cleanly using ONLY admittedExhibitsOnly and swornTestimonyRecordComplete, accurately reflecting opposing counsel's cross-examination, and concluding with a complete final sentence.`
    );
  }

  if (currentDraft) {
    lastCheck = validateOpposingClosingAgainstRecord(currentDraft, casePublic);
    if (lastCheck.hardValid) {
      return currentDraft;
    }
  }

  const failedRules = lastCheck?.failedRules.length
    ? lastCheck.failedRules
    : ['DRAFT_GENERATION_UNAVAILABLE'];
  const failedViolations = lastCheck?.violations ?? [];
  console.warn(
    `[OpposingClosingFallback] caseId=${casePublic.caseId} stock closing fallback used; failedRules=[${failedRules.join(', ')}] violations=${JSON.stringify(failedViolations)}`
  );
  return buildSafeAdmittedOnlyFallbackClosing(casePublic, proj);
}

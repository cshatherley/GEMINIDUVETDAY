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
  resolveVoiceReasoningEngine,
} from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';
import { buildOpposingCounselProjection } from '../projections/case-projections.js';
import type { OpposingCounselPrivateBrief } from '../truth-vault/schema.js';
import {
  callClaudeNonJudgeJson,
  callClaudeNonJudgeText,
} from '../voice/claude-nonjudge-client.js';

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

  if (
    resolveVoiceReasoningEngine(engine) === 'FISH_CLAUDE' &&
    getProviderKey('ANTHROPIC_API_KEY')
  ) {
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
    // If the immediately preceding question was struck on a sustained objection and we are below the raw safety ceiling,
    // prevent premature surrender unless we are in optional Re-Examination with 0 questions needed!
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

    // When tendering an exhibit during live witness examination, place it before the witness too (#11)
    const validPut =
      parsed.putExhibitIdToWitness &&
      proj.disclosedDossier.some((d) => d.evidenceId === parsed.putExhibitIdToWitness)
        ? parsed.putExhibitIdToWitness
        : validTender;

    const fullDoc = validTender
      ? params.casePublic.dossier.find((d) => d.evidenceId === validTender)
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
  'cannot',
  'case',
  'charge',
  'charged',
  'clear',
  'clearly',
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
  'court',
  'crown',
  'defence',
  'defense',
  'direct',
  'disclosed',
  'disclosure',
  'dispute',
  'doubt',
  'during',
  'each',
  'either',
  'element',
  'elements',
  'entered',
  'entire',
  'established',
  'evening',
  'every',
  'evidence',
  'examination',
  'exhibit',
  'exhibits',
  'explained',
  'facts',
  'failed',
  'first',
  'found',
  'fourth',
  'friend',
  'from',
  'further',
  'given',
  'guilty',
  'having',
  'heard',
  'holder',
  'honour',
  'however',
  'identified',
  'indictment',
  'individual',
  'inference',
  'intent',
  'invite',
  'invites',
  'issue',
  'itself',
  'judge',
  'judgment',
  'justice',
  'known',
  'ladyship',
  'lawful',
  'learned',
  'leave',
  'leaves',
  'lordship',
  'made',
  'make',
  'makes',
  'making',
  'matter',
  'matters',
  'means',
  'might',
  'morning',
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
  'second',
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
  'suggest',
  'suggested',
  'suggests',
  'sworn',
  'taken',
  'testified',
  'testimony',
  'their',
  'there',
  'therefore',
  'these',
  'thing',
  'things',
  'third',
  'those',
  'though',
  'three',
  'through',
  'times',
  'today',
  'together',
  'total',
  'trial',
  'truth',
  'under',
  'until',
  'upon',
  'verdict',
  'whether',
  'which',
  'while',
  'whilst',
  'whole',
  'whose',
  'within',
  'without',
  'witness',
  'witnesses',
  'words',
  'would',
]);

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
  provedMonetarySet: Set<string>;
} {
  const admittedDocs = casePublic.dossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const admittedIdsSet = new Set(admittedDocs.map((d) => d.evidenceId.toUpperCase()));
  const unadmittedDocs = casePublic.dossier.filter(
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
    ...(casePublic.statutoryElementsToProve || []),
    ...alwaysKnownNames,
    ...admittedDocs.map(
      (d) =>
        `${d.evidenceId} ${d.title} ${d.sourceAttribution} ${d.documentDate} ${d.provenanceSummary} ${d.summary} ${d.pages.map((p) => `${p.heading || ''} ${p.body}`).join(' ')}`
    ),
    ...swornTurns.map((u) => `${u.speakerName}: ${u.text}`),
  ].join('\n');

  const provedMonetarySet = new Set(
    extractNormalizedMonetarySet(rawProved).map((x) => x.canonical)
  );

  return {
    admittedDocs,
    unadmittedDocs,
    swornTurns,
    provedTextLower: rawProved.toLowerCase(),
    provedMonetarySet,
  };
}

/**
 * Review Point 5: Case-agnostic extraction of unadmitted exhibit IDs, proper names,
 * quoted codes, distinctive document-title nouns, 3-word content phrases, and genuine
 * non-accused culpable admissions (excluding innocent emergency reports like "I called the fire brigade").
 */
export function collectForbiddenUnadmittedMarkers(casePublic: CasePublic): {
  unadmittedIds: string[];
  forbiddenTopicPhrases: Array<{ phrase: string; sourceEvidenceId: string }>;
  unadmittedThreeWordPhrases: Array<{ phrase: string; sourceEvidenceId: string }>;
  witnessesWithSwornThirdPartyDeviceOrActAdmissions: string[];
} {
  const { unadmittedDocs, swornTurns, provedTextLower } = buildProvedRecordCorpus(casePublic);
  const candidatePhrases: Array<{ phrase: string; sourceEvidenceId: string }> = [];
  const threeWordCandidates: Array<{ phrase: string; sourceEvidenceId: string }> = [];

  for (const doc of unadmittedDocs) {
    const fullDocText = `${doc.title}\n${doc.summary}\n${doc.pages.map((p) => `${p.heading || ''}\n${p.body}`).join('\n')}`;

    // 1. Multi-word capitalized proper-noun entities (e.g. "Marcus Hoyle", "Nurse Gable", "Lantern Club", "Kingsway Depot")
    const properMatches =
      fullDocText.match(/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,3}\b/g) || [];
    for (const pn of properMatches) {
      const trimmed = pn.replace(/\s+/g, ' ').trim();
      const words = trimmed.split(' ');
      if (words.every((w) => GENERIC_DOC_TITLE_STOPWORDS.has(w.toLowerCase()) || COMMON_ENGLISH_STOPWORDS.has(w.toLowerCase()))) {
        continue;
      }
      const lower = trimmed.toLowerCase();
      if (!provedTextLower.includes(lower)) {
        candidatePhrases.push({ phrase: trimmed, sourceEvidenceId: doc.evidenceId });
      }
    }

    // 2. Distinctive content nouns from the unadmitted document's title (e.g. "voicemail", "letter", "locker", "screenshot", "dining")
    const titleWords = doc.title.match(/\b[A-Za-z]{5,}\b/g) || [];
    for (const tw of titleWords) {
      const twl = tw.toLowerCase();
      if (GENERIC_DOC_TITLE_STOPWORDS.has(twl) || COMMON_ENGLISH_STOPWORDS.has(twl)) continue;
      if (!new RegExp(`\\b${twl}\\b`, 'i').test(provedTextLower)) {
        candidatePhrases.push({ phrase: twl, sourceEvidenceId: doc.evidenceId });
      }
    }

    // 3. Quoted numbers or short codes inside unadmitted documents (e.g. "142", '142')
    const quotedCodes = fullDocText.match(/["']([A-Za-z0-9-]{2,12})["']/g) || [];
    for (const qc of quotedCodes) {
      const qcl = qc.toLowerCase();
      if (!provedTextLower.includes(qcl)) {
        candidatePhrases.push({ phrase: qc, sourceEvidenceId: doc.evidenceId });
      }
    }

    // 4. Distinctive 3-word content n-grams from unadmitted body/summary (catches threats/quotes like "burn the harbour", "manifest before dawn")
    const bodyText = `${doc.summary} ${doc.pages.map((p) => p.body).join(' ')}`
      .toLowerCase()
      .replace(/[^a-z0-9£\s]+/g, ' ');
    const tokens = bodyText.split(/\s+/).filter((t) => t.length >= 2);
    for (let i = 0; i + 2 < tokens.length; i++) {
      const w1 = tokens[i]!;
      const w2 = tokens[i + 1]!;
      const w3 = tokens[i + 2]!;
      const contentCount = [w1, w2, w3].filter(
        (w) =>
          w.length >= 4 &&
          !COMMON_ENGLISH_STOPWORDS.has(w) &&
          !GENERIC_DOC_TITLE_STOPWORDS.has(w) &&
          !/^\d+$/.test(w)
      ).length;
      if (contentCount < 2) continue;
      const tri = `${w1} ${w2} ${w3}`;
      if (!provedTextLower.includes(tri)) {
        threeWordCandidates.push({ phrase: tri, sourceEvidenceId: doc.evidenceId });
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

/**
 * Review Point 5: Case-agnostic programmatic audit of an Opposing Closing Speech against
 * Admitted Exhibits and the complete non-struck Courtroom Transcript:
 * 1. Must be structurally complete prose.
 * 2. Must not cite any unadmitted exhibit ID.
 * 3. Must not cite any monetary figure, calendar date, 24h clock timestamp, proper name,
 *    document genre, or 3-word content phrase absent from the admitted record & sworn testimony.
 * 4. Must not make false claims about what opposing counsel ("my learned friend" / "the defence" /
 *    "the Crown") did or did not suggest, name, or challenge on the transcript.
 */
export function validateOpposingClosingAgainstRecord(
  speech: string,
  casePublic: CasePublic
): { valid: boolean; violations: string[] } {
  const violations: string[] = [];
  if (!isStructurallyCompleteProse(speech)) {
    violations.push('Speech ended mid-word or mid-sentence without terminal punctuation.');
  }

  const { admittedDocs, swornTurns, provedTextLower, provedMonetarySet } =
    buildProvedRecordCorpus(casePublic);
  const admittedIdsSet = new Set(admittedDocs.map((d) => d.evidenceId.toUpperCase()));
  const markers = collectForbiddenUnadmittedMarkers(casePublic);

  // 1. Any explicit exhibit reference (DOC-xxx / INT-xxx / EX-xxx) not in admittedIdsSet
  const citedIds = speech.match(/\b(?:DOC|INT|EX)-\d+\b/gi) || [];
  for (const cid of citedIds) {
    if (!admittedIdsSet.has(cid.toUpperCase())) {
      violations.push(`Referenced unadmitted exhibit ID "${cid.toUpperCase()}".`);
    }
  }
  for (const badId of markers.unadmittedIds) {
    const escaped = badId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(speech)) {
      const msg = `Referenced unadmitted exhibit ID "${badId}".`;
      if (!violations.includes(msg)) violations.push(msg);
    }
  }

  // 2. Monetary sums in speech must exist in provedMonetarySet
  for (const money of extractNormalizedMonetarySet(speech)) {
    if (!provedMonetarySet.has(money.canonical)) {
      violations.push(
        `Cited monetary figure "${money.raw}", which does not appear in any admitted exhibit or sworn testimony.`
      );
    }
  }

  // 3. Specific calendar dates ("19 November") and 24h clock timestamps ("03:42") must exist in provedTextLower
  const speechDates =
    speech.match(
      /\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/gi
    ) || [];
  for (const dt of speechDates) {
    const normDate = dt.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!provedTextLower.includes(normDate)) {
      violations.push(
        `Cited date "${dt}", which is absent from admitted exhibits and sworn testimony.`
      );
    }
  }

  const speechTimes = speech.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/g) || [];
  for (const tm of speechTimes) {
    if (!provedTextLower.includes(tm)) {
      violations.push(
        `Cited timestamp "${tm}", which is absent from admitted exhibits and sworn testimony.`
      );
    }
  }

  // 4. Unadmitted proper names, document-title words, quoted codes, and 3-word content phrases
  const lowerSpeech = speech.toLowerCase();
  const normalizedSpeechWords = lowerSpeech.replace(/[^a-z0-9£\s]+/g, ' ').replace(/\s+/g, ' ');

  for (const fp of markers.forbiddenTopicPhrases) {
    const target = fp.phrase.toLowerCase();
    const isSingleWord = /^[a-z0-9-]+$/i.test(target);
    const matched = isSingleWord
      ? new RegExp(`\\b${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(speech)
      : lowerSpeech.includes(target);
    if (matched) {
      violations.push(
        `Mentioned unadmitted material "${fp.phrase}" (from unadmitted ${fp.sourceEvidenceId}), which is not in the admitted record or sworn testimony.`
      );
    }
  }

  for (const tri of markers.unadmittedThreeWordPhrases) {
    if (normalizedSpeechWords.includes(tri.phrase)) {
      violations.push(
        `Quoted or paraphrased unadmitted content "${tri.phrase}" (from unadmitted ${tri.sourceEvidenceId}).`
      );
      break;
    }
  }

  // 5. Transcript audit of claims about what the other side ("my learned friend" / "the defence" / "counsel") did or didn't say/suggest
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

      // (a) Check if opposing counsel explicitly put/named a non-accused person (or "another individual/officer") on those topic words!
      const otherSideNamedThirdPartyOnTopic = otherSideTurns.some((t) => {
        const tl = t.text.toLowerCase();
        const mentionsThirdParty =
          nonAccusedSurnames.some((sn) => tl.includes(sn)) ||
          /\banother\s+(?:individual|person|officer|member|employee|operator)\b/.test(tl);
        if (!mentionsThirdParty) return false;
        if (claimTopicWords.length === 0) return true;
        return claimTopicWords.some((tw) => tl.includes(tw));
      });

      // (b) Check if a non-accused witness gave a sworn culpable/unauthorized admission matching the topic (or blanket claim)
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
        violations.push(
          `Falsely claimed opposing counsel did not suggest or identify another person ("${sent.trim()}"), contradicting the courtroom transcript${detailSuffix}.`
        );
      }
      continue;
    }

    // Check general "my learned friend / the defence has never challenged / disputed / questioned <topic>" claims
    const deniedTopicMatch = sent.match(
      /\b(?:my\s+learned\s+friend|the\s+defen[cs]e|defen[cs]e\s+counsel|the\s+crown|the\s+prosecution|counsel)\s+(?:has|have|had|did)\s+(?:not|never)\s+(?:challenged?|disputed?|questioned?|contested?|addressed?)\s+([^.?!]{6,140})/i
    );
    if (deniedTopicMatch && otherSideCorpusLower) {
      const targetWords = (deniedTopicMatch[1]!.toLowerCase().match(/\b[a-z]{5,}\b/g) || []).filter(
        (w) => !COMMON_ENGLISH_STOPWORDS.has(w)
      );
      const matchedInOtherSide = targetWords.filter((w) => otherSideCorpusLower.includes(w));
      if (targetWords.length >= 2 && matchedInOtherSide.length >= Math.ceil(targetWords.length * 0.6)) {
        violations.push(
          `Falsely claimed opposing counsel never challenged or addressed "${deniedTopicMatch[1]!.trim()}", which was addressed on the transcript.`
        );
      }
    }
  }

  return { valid: violations.length === 0, violations };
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
 * Independent Opposing Closing Speech (#1, #10, #12, #14, #40 & Review Point 5):
 * - Synthesizes ONLY Admitted Exhibits + complete non-struck Sworn Testimony.
 * - Excludes both pre-trial `counselBrief` AND Opening Speeches so unadmitted assertions
 *   foreshadowed in Opening can NEVER leak into Closing.
 * - Re-validates after EVERY rewrite (`validateOpposingClosingAgainstRecord`), never splices
 *   placeholder text like "unadmitted material", and falls back to a deterministic admitted-only
 *   closing if rewrites still violate the closed record.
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

  // CRITICAL (Review Point 5): Exclude `counselBrief` AND exclude Opening Speeches (which may contain unadmitted previews)!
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
    ...(hasOpponentSpokenClosing
      ? { opponentClosingSpeechDelivered: casePublic.playerClosingTranscript }
      : {}),
  };

  const forbiddenSummary = [
    markers.unadmittedIds.length > 0
      ? `Unadmitted exhibit IDs (STRICTLY FORBIDDEN — never cite or refer to them): ${markers.unadmittedIds.join(', ')}.`
      : '',
    markers.forbiddenTopicPhrases.length > 0
      ? `Unadmitted names, items, and topics absent from admitted evidence (STRICTLY FORBIDDEN — do NOT mention at all): ${markers.forbiddenTopicPhrases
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

    if (
      resolveVoiceReasoningEngine(engine) === 'FISH_CLAUDE' &&
      getProviderKey('ANTHROPIC_API_KEY')
    ) {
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
  for (let rewriteAttempt = 0; rewriteAttempt < 2 && currentDraft; rewriteAttempt++) {
    const check = validateOpposingClosingAgainstRecord(currentDraft, casePublic);
    if (check.valid) {
      return currentDraft;
    }
    currentDraft = await generateDraft(
      `Your previous draft violated closed-record verification:\n- ${check.violations.join('\n- ')}\nRewrite the entire Closing Speech cleanly using ONLY admittedExhibitsOnly and swornTestimonyRecordComplete, accurately reflecting opposing counsel's cross-examination, and concluding with a complete final sentence.`
    );
  }

  if (currentDraft && validateOpposingClosingAgainstRecord(currentDraft, casePublic).valid) {
    return currentDraft;
  }

  // Review Point 5: Rewrites still failed validation (or provider unavailable) — return deterministic safe closing built strictly from admitted evidence!
  return buildSafeAdmittedOnlyFallbackClosing(casePublic, proj);
}

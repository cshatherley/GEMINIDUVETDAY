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

/**
 * Extracts distinctive 1–3 word phrases/keywords from unadmitted dossier items that NEVER appear
 * anywhere in admitted exhibits or non-struck sworn witness testimony, so Closing Speeches can be
 * audited programmatically against smuggling unadmitted facts (#14).
 */
export function collectForbiddenUnadmittedMarkers(casePublic: CasePublic): {
  unadmittedIds: string[];
  forbiddenTopicPhrases: Array<{ phrase: string; sourceEvidenceId: string }>;
  witnessesWithSwornThirdPartyDeviceOrActAdmissions: string[];
} {
  const admittedDocs = casePublic.dossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const admittedIdsSet = new Set(admittedDocs.map((d) => d.evidenceId.toUpperCase()));
  const unadmittedDocs = casePublic.dossier.filter(
    (d) => !admittedIdsSet.has(d.evidenceId.toUpperCase())
  );

  // Build corpus of what IS legitimately in evidence: Admitted Exhibits + Non-Struck Sworn Testimony (NOT Opening Speeches!)
  const swornTurns = casePublic.courtTranscript.filter(
    (u) => !u.struckFromRecord && !u.isAdvocacyOnly
  );
  const provedCorpus = [
    ...admittedDocs.map(
      (d) =>
        `${d.evidenceId} ${d.title} ${d.provenanceSummary} ${d.summary} ${d.pages.map((p) => `${p.heading || ''} ${p.body}`).join(' ')}`
    ),
    ...swornTurns.map((u) => `${u.speakerName}: ${u.text}`),
  ]
    .join('\n')
    .toLowerCase();

  const candidatePhrases: Array<{ phrase: string; sourceEvidenceId: string }> = [];
  const artifactKeywords = [
    'voicemail',
    'restaurant bill',
    'dining bill',
    'club booking',
    'lantern club',
    'handwritten "142"',
    "handwritten '142'",
    'note bearing "142"',
    "note bearing '142'",
  ];

  for (const doc of unadmittedDocs) {
    const docTextLower = `${doc.title} ${doc.summary} ${doc.pages.map((p) => p.body).join(' ')}`.toLowerCase();
    for (const kw of artifactKeywords) {
      if (docTextLower.includes(kw) && !provedCorpus.includes(kw)) {
        candidatePhrases.push({ phrase: kw, sourceEvidenceId: doc.evidenceId });
      }
    }
    // Also extract capitalized 2-word proper nouns from the unadmitted document's title (e.g., "Lantern Club")
    const titleProperNouns =
      doc.title.match(/\b[A-Z][a-z]{3,}\s+[A-Z][a-z]{3,}\b/g) || [];
    for (const pn of titleProperNouns) {
      const pnl = pn.toLowerCase();
      if (
        !/^(witness statement|interview record|pre-trial interview|photograph of|extract of|digital device|municipal tender|itemised telephone)$/i.test(
          pnl
        ) &&
        !provedCorpus.includes(pnl)
      ) {
        candidatePhrases.push({ phrase: pn, sourceEvidenceId: doc.evidenceId });
      }
    }
  }

  // Deduplicate forbidden phrases
  const seenPhrases = new Set<string>();
  const forbiddenTopicPhrases: Array<{ phrase: string; sourceEvidenceId: string }> = [];
  for (const item of candidatePhrases) {
    const key = item.phrase.toLowerCase();
    if (seenPhrases.has(key)) continue;
    seenPhrases.add(key);
    forbiddenTopicPhrases.push(item);
  }

  // Detect whether any non-accused witness gave non-struck sworn testimony admitting operating/unlocking/accessing/calling
  const accusedIds = new Set(
    casePublic.cast
      .filter((m) => m.courtRole === 'CLIENT_ACCUSED')
      .map((m) => m.characterId)
  );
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
    if (
      /\bI\s+(?:did\s+)?(?:unlock(?:ed)?|open(?:ed)?|access(?:ed)?|used|took|entered\s+the\s+(?:passcode|code)|rang|telephoned|called)\b/i.test(
        u.text
      )
    ) {
      witnessesWithAdmissions.add(u.speakerName);
    }
  }

  return {
    unadmittedIds: unadmittedDocs.map((d) => d.evidenceId),
    forbiddenTopicPhrases,
    witnessesWithSwornThirdPartyDeviceOrActAdmissions: [...witnessesWithAdmissions],
  };
}

/**
 * Programmatically checks an Opposing Closing Speech against the Admitted Record and non-struck
 * Sworn Transcript (#14, #40):
 * 1. Must be structurally complete prose (no mid-word / mid-sentence cut-off).
 * 2. Must not cite any unadmitted exhibit ID or unadmitted-only document topic.
 * 3. Must not assert that the opposing side failed to name/identify another person if a named witness
 *    explicitly made sworn admissions on the non-struck transcript.
 */
export function validateOpposingClosingAgainstRecord(
  speech: string,
  casePublic: CasePublic
): { valid: boolean; violations: string[] } {
  const violations: string[] = [];
  if (!isStructurallyCompleteProse(speech)) {
    violations.push('Speech ended mid-word or mid-sentence without terminal punctuation.');
  }

  const markers = collectForbiddenUnadmittedMarkers(casePublic);
  for (const badId of markers.unadmittedIds) {
    const escaped = badId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(speech)) {
      violations.push(`Referenced unadmitted exhibit ID "${badId}".`);
    }
  }

  const lowerSpeech = speech.toLowerCase();
  for (const fp of markers.forbiddenTopicPhrases) {
    // Allow explicitly disclaiming something only if opponent raised it, UNLESS it wasn't even in opponent's closing;
    // safest courtroom rule (#14): unadmitted exhibits/facts never admitted in evidence must not be mentioned at all!
    if (lowerSpeech.includes(fp.phrase.toLowerCase())) {
      violations.push(
        `Mentioned unadmitted material "${fp.phrase}" (from unadmitted ${fp.sourceEvidenceId}), which is NOT in the admitted record or sworn testimony.`
      );
    }
  }

  if (markers.witnessesWithSwornThirdPartyDeviceOrActAdmissions.length > 0) {
    const falseNoOneNamedPatterns = [
      /\b(?:defence|defense|counsel)\s+(?:has|have|had)\s+(?:not\s+)?(?:named|identified|pointed\s+to|put\s+forward|adduced\s+evidence\s+of)\s+(?:no\s+one|nobody|no\s+other\s+(?:person|individual|operator|witness)|any\s+other\s+(?:person|individual|operator|witness)|anyone\s+else)\b/i,
      /\bno\s+other\s+(?:person|individual|operator|witness)\s+(?:has\s+been|was)\s+(?:named|identified|suggested)\b/i,
      /\bnobody\s+else\s+(?:has\s+been|was)\s+(?:named|identified|suggested)\b/i,
    ];
    for (const pat of falseNoOneNamedPatterns) {
      if (pat.test(speech)) {
        violations.push(
          `Falsely claimed no other individual was named or identified, contradicting sworn testimony on the record from ${markers.witnessesWithSwornThirdPartyDeviceOrActAdmissions.join(', ')}.`
        );
        break;
      }
    }
  }

  return { valid: violations.length === 0, violations };
}

/**
 * Independent Opposing Closing Speech (#1, #10, #12, #14, #40):
 * - Synthesizes ONLY Admitted Exhibits + complete non-struck Sworn Testimony.
 * - Excludes pre-trial `counselBrief.caseTheoryFromDisclosedFile` so unadmitted pre-trial items
 *   (like an untendered restaurant bill or voicemail) can NEVER leak into Closing!
 * - Programmatically verified against `validateOpposingClosingAgainstRecord` with automatic repair.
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
  const openingSpeechesForContextOnly = nonStruckTranscript.filter(
    (u) => u.isAdvocacyOnly && u.stage === 'TRIAL_OPENING'
  );
  const hasOpponentSpokenClosing = Boolean(casePublic.playerClosingTranscript?.trim());

  // CRITICAL (#14): Do NOT include `counselBrief` (pre-trial theories based on unadmitted files)!
  const strictClosingPayload = {
    caseTitle: proj.caseTitle,
    jurisdictionName: proj.jurisdictionName,
    courtDivision: proj.courtDivision,
    presidingJudgeName: proj.presidingJudgeName,
    indictmentCharge: proj.indictmentCharge,
    statutoryElementsToProve: proj.statutoryElementsToProve,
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
    openingAddressesAdvocacyNotEvidence: openingSpeechesForContextOnly.map((u) => ({
      seq: u.sequenceNumber,
      speakerName: u.speakerName,
      note: 'WARNING: Opening speech is advocacy ONLY — NEVER treat facts mentioned in Opening as proved unless backed by admittedExhibitsOnly or swornTestimonyRecordComplete!',
      text: u.text,
    })),
    opponentClosingSpeechIfDelivered:
      casePublic.playerClosingTranscript ||
      '(Not yet delivered — as Crown Counsel you address the Bench first)',
  };

  const forbiddenSummary = [
    markers.unadmittedIds.length > 0
      ? `Unadmitted exhibit IDs (FORBIDDEN): ${markers.unadmittedIds.join(', ')}.`
      : '',
    markers.forbiddenTopicPhrases.length > 0
      ? `Unadmitted document topics absent from evidence (FORBIDDEN — do NOT mention at all, even if foreshadowed in Opening): ${markers.forbiddenTopicPhrases.map((f) => `"${f.phrase}"`).join(', ')}.`
      : '',
    markers.witnessesWithSwornThirdPartyDeviceOrActAdmissions.length > 0
      ? `SWORN RECORD ACCURACY: ${markers.witnessesWithSwornThirdPartyDeviceOrActAdmissions.join(', ')} gave sworn testimony containing direct admissions on the transcript. Deal honestly with what they actually admitted in swornTestimonyRecordComplete — NEVER falsely claim that no other person was named or identified!`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const sysPrompt = [
    `You are ${brief.fullName}, ${proj.opposingRole} Counsel (${brief.advocacyStyle}) delivering your final spoken Closing Speech before ${proj.presidingJudgeName} (address strictly as "${honorific}" or "${addr.referential}", bench trial sitting WITHOUT a jury) in the High Court of Assize of New Albion.`,
    `HARD EVIDENTIARY BOUNDARIES (Assize Code § 2 & § 5):`,
    `1. You may ONLY rely on Admitted Exhibits (${admitted.map((a) => `${a.evidenceId}: "${a.title}"`).join('; ') || 'NONE ADMITTED'}) and non-struck Sworn Testimony in swornTestimonyRecordComplete.`,
    `2. Anything mentioned in an Opening Speech that was NEVER subsequently proved by an Admitted Exhibit or Sworn Testimony is NOT in evidence — you MUST NOT rely on it or mention unadmitted documents/facts.`,
    ...(forbiddenSummary ? [forbiddenSummary] : []),
    hasOpponentSpokenClosing
      ? `3. Respond directly to your opponent's delivered closing speech and challenge their weakest inferential leaps on the admitted record.`
      : `3. As Crown Counsel addressing the Bench first before the Defence's final reply, marshal the Admitted Exhibits and sworn testimony candidly and persuasively against each statutory element, confronting any difficult witness admissions head-on rather than pretending they did not happen.`,
    `4. Deliver 3 tight, complete paragraphs of authentic British courtroom advocacy concluding with a clear submission asking ${honorific} to return ${proj.opposingRole === 'PROSECUTION' ? 'GUILTY' : 'NOT GUILTY'}. Output ONLY spoken words (no jury references, no asterisks/stage directions) and finish your final sentence completely.`,
  ].join('\n');

  const userPayload = JSON.stringify(strictClosingPayload);

  const scrubResidualUnadmittedIds = (speech: string): string => {
    let out = cleanAdvocacySpeech(speech, proj.presidingJudgeName);
    for (const badId of markers.unadmittedIds) {
      const escaped = badId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), 'unadmitted material');
    }
    return out;
  };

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
      temperature: 0.55,
    });
    return openAiOut ? cleanAdvocacySpeech(openAiOut, proj.presidingJudgeName) : null;
  };

  let draft = await generateDraft();
  if (draft) {
    const check = validateOpposingClosingAgainstRecord(draft, casePublic);
    if (!check.valid) {
      const repaired = await generateDraft(
        `Your previous draft violated record-isolation rules:\n- ${check.violations.join('\n- ')}\nRewrite the entire Closing Speech cleanly removing every unadmitted reference, respecting all sworn testimony on the transcript, and ending with a complete concluding sentence.`
      );
      if (repaired) {
        draft = repaired;
      }
    }
    return scrubResidualUnadmittedIds(draft);
  }

  // Deterministic offline fallback strictly derived from admitted exhibits ONLY (never counselBrief!)
  const admittedSummary =
    admitted.length > 0
      ? `the ${admitted.length} admitted exhibits on the Court Record (${admitted.map((a) => `${a.evidenceId} "${a.title}"`).join(', ')})`
      : 'the sworn testimony heard before this Court';
  return scrubResidualUnadmittedIds(
    `May it please ${honorific}. On the closed record before the Court, ${proj.opposingRole === 'PROSECUTION' ? 'the Crown' : 'the Defence'} relies strictly upon ${admittedSummary} together with the sworn answers tested in open examination under Assize Code § 2 and § 5. Every unadmitted assertion outside that record falls away, and upon the proved evidence we invite ${honorific} to enter a verdict of ${proj.opposingRole === 'PROSECUTION' ? 'Guilty' : 'Not Guilty'}.`
  );
}

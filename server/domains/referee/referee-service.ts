/**
 * THE RECORD STANDS — Referee AI: Apprentice Guide, 3-Consultation Tutor & Procedural Bench
 *
 * SECURITY DOMAIN 4:
 * Strictly isolated from `truth-vault`! Operates exclusively on `RefereeTutorProjection`
 * (player-visible dossier items, read/unread state, notebook, and public procedural rules).
 */

import OpenAI from 'openai';
import {
  NEW_ALBION_ASSIZE_RULES,
  type ObjectionGround,
} from '../../../src/shared/rules.js';
import type { CasePublic, VoiceReasoningEngine } from '../../../src/shared/types.js';
import {
  SERVER_CONFIG,
  getProviderKey,
  resolveVoiceReasoningEngine,
} from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';
import { buildRefereeTutorProjection } from '../projections/case-projections.js';
import { callClaudeNonJudgeJson } from '../voice/claude-nonjudge-client.js';

export const CASE_1_GRADUATION_QUOTE =
  "Well done, Counsel. You've learned the fundamentals. You're on your own now. For your next case, and each case thereafter, I'm available three times if you need me.";

/**
 * Generates contextual phase-aware guidance banners for Case 1 (Apprenticeship)
 * without revealing the hidden canonical truth or prescribing exact questions.
 */
export function getGuidedApprenticeshipPromptForState(casePublic: CasePublic): {
  stepTitle: string;
  guidanceText: string;
  suggestedNextAction: string;
} | null {
  if (!casePublic.isGuidedTutorial || casePublic.hints.tutorialOptedOut) {
    return null;
  }

  const readCount = casePublic.notebook.readEvidenceIds.length;
  const noteCount =
    casePublic.notebook.annotations.length +
    casePublic.notebook.timelineEntries.length +
    (casePublic.notebook.caseTheorySummary.trim() ? 1 : 0);
  const interviewTurns = casePublic.interviews.reduce((s, i) => s + i.utterances.length, 0);
  const admittedCount = casePublic.dossier.filter((d) => d.exhibitStatus === 'ADMITTED').length;

  switch (casePublic.currentStage) {
    case 'BRIEFING':
      return {
        stepTitle: 'Apprenticeship 1/8 — Understand Your Brief & Burden',
        guidanceText: `You are instructed as ${casePublic.playerRole} Counsel in ${casePublic.caseTitle}. Remember Assize Code § 2: the Presiding Judge knows nothing of your dossier until you admit exhibits or elicit sworn testimony in court.`,
        suggestedNextAction: 'Tap "Enter Chambers Preparation" to open the Disclosure Filing System.',
      };
    case 'PREPARATION':
      if (readCount < 3) {
        return {
          stepTitle: 'Apprenticeship 2/8 — Audit the Disclosure Bundle',
          guidanceText: `You have read ${readCount} of ${casePublic.dossier.length} files. Start with the Incident Summary, then compare dated Witness Statements against technical or timing logs—not every suspicious detail is decisive, and some critical facts hide in routine records.`,
          suggestedNextAction: 'Read at least 3 dossier files and try "Pin to Compare" on two related records.',
        };
      }
      if (noteCount === 0) {
        return {
          stepTitle: 'Apprenticeship 3/8 — Record Your Case Theory',
          guidanceText:
            'Strong advocates organize contradictions before stepping into court. Pin a key quote or add an entry to your private Case Theory Notebook—opposing counsel and the Judge can never see your private notes.',
          suggestedNextAction: 'Open the Notebook tab and jot a working theory or pin a clue.',
        };
      }
      if (interviewTurns < 2) {
        return {
          stepTitle: 'Apprenticeship 4/8 — Conduct a Live Voice Pre-Trial Interview',
          guidanceText: `Use your microphone in the Speak tab to question an eligible participant (${
            casePublic.playerRole === 'DEFENCE'
              ? 'start with your client under confidential privilege, then test a disclosed witness'
              : 'question a disclosed witness about timing and provenance'
          }). Pause freely to read files—our patient listener waits for you.`,
          suggestedNextAction: 'Open Speak, choose a witness, tap the Microphone, and ask natural follow-up questions.',
        };
      }
      return {
        stepTitle: 'Apprenticeship 5/8 — Ready for Old St. Jude’s Courtroom',
        guidanceText:
          'You have inspected key files, made notes, and recorded pre-trial interview answers (saved automatically in your Dossier as an Interview Transcript). Whenever your strategy is set, convene the Assize hearing.',
        suggestedNextAction: 'Tap "Convene Trial in Courtroom" when ready to deliver your Opening Address.',
      };
    case 'TRIAL_OPENING':
      return {
        stepTitle: 'Apprenticeship 6/8 — Opening Address to the Bench',
        guidanceText:
          'Frame your case theory concisely for the Judge using your microphone. Keep it focused: Opening speeches orient the Bench, but under Assize Code § 5 they are recorded as advocacy, not proof.',
        suggestedNextAction: 'Deliver your spoken Opening Address (or waive briefly) and hear Opposing Counsel.',
      };
    case 'TRIAL_PROSECUTION_CASE':
    case 'TRIAL_DEFENCE_CASE':
      return {
        stepTitle: 'Apprenticeship 7/8 — Examination, Exhibits & Objections',
        guidanceText: `Admitted Exhibits so far: ${admittedCount}. Call a witness to the Witness Box, question them live with your voice, use "Show Witness" to confront them with a Dossier ID, and formally "Tender Exhibit" so crucial documents enter the Judge's closed record!`,
        suggestedNextAction:
          admittedCount === 0
            ? 'Call a witness and formally Tender at least one key Exhibit ID into the Court Record.'
            : 'Cross-examine on inconsistencies, object if Opposing Counsel oversteps, then advance to Closing Speeches.',
      };
    case 'TRIAL_CLOSING':
      return {
        stepTitle: 'Apprenticeship 8/8 — Final Spoken Closing Argument',
        guidanceText:
          'Speak naturally into your microphone and tie the Admitted Exhibits and Sworn Testimony directly to the statutory elements and burden of proof. You can fix any speech-recognition typos before submitting to the Bench.',
        suggestedNextAction: 'Deliver your spoken Closing Speech, review the transcript, and submit for Judgment.',
      };
    case 'VERDICT_LOCKED':
    case 'POST_TRIAL_REVEAL':
      return {
        stepTitle: 'Apprenticeship Complete',
        guidanceText: CASE_1_GRADUATION_QUOTE,
        suggestedNextAction: 'Unseal the Canonical Truth Comparison or start Case 2 on your own.',
      };
    default:
      return null;
  }
}

/**
 * Investigative Consultation Reply Generator (strictly player-visible projection ONLY!)
 */
export async function generateRefereeInvestigativeGuidance(params: {
  casePublic: CasePublic;
  playerQuestion: string;
  engine?: VoiceReasoningEngine | string | null;
}): Promise<{ replyText: string; referencedEvidenceIds: string[] }> {
  const proj = buildRefereeTutorProjection(params.casePublic);
  const selectedEngine = resolveVoiceReasoningEngine(params.engine);
  const systemPrompt = [
    `You are the Senior Clerk Referee in "The Record Stands".`,
    `SECURITY & FAIRNESS RULE: You do NOT know the secret canonical truth—you have ONLY the player's legitimately available dossier summaries, read/unread flags, notebook, and the New Albion Assize Code.`,
    `Guide attention like a wise British chambers pupil-master: point out unread categories, suggest comparing two specific existing documents in their bundle, highlight where an inference in their notebook lacks admissible proof, or remind them of authentication requirements (Assize Code § 3).`,
    `NEVER claim to know who is truly guilty, never invent facts, and clearly distinguish evidence from inference.`,
    `Return JSON: {"replyText": "2-4 concise paragraphs of tactical clerk guidance", "referencedEvidenceIds": ["DOC-..."]}`,
  ].join('\n');
  const userPayload = JSON.stringify({
    playerQuestion: params.playerQuestion,
    tutorProjection: proj,
  });

  if (selectedEngine === 'FISH_CLAUDE' && getProviderKey('ANTHROPIC_API_KEY')) {
    try {
      const { parsed } = await callClaudeNonJudgeJson<{
        replyText?: string;
        referencedEvidenceIds?: string[];
      }>({
        caseId: params.casePublic.caseId,
        operation: 'referee_investigative_consultation',
        tier: 'FAST',
        systemPrompt,
        userPrompt: userPayload,
        maxTokens: 900,
      });
      const validIds = (parsed.referencedEvidenceIds || []).filter((id) =>
        proj.availableDossierSummaries.some((d) => d.evidenceId === id)
      );
      return {
        replyText:
          parsed.replyText ||
          'Review unread items in your disclosure bundle and verify how each key exhibit will be authenticated in court.',
        referencedEvidenceIds: validIds,
      };
    } catch {
      // Fall through cleanly if transient error
    }
  }

  const apiKey = getProviderKey('OPENAI_API_KEY');

  if (!apiKey) {
    const unread = proj.availableDossierSummaries.filter((d) => !d.wasReadByPlayer);
    return {
      replyText: unread.length
        ? `Counsel, from the files currently on your desk, you have not yet examined ${unread
            .slice(0, 3)
            .map((u) => `${u.evidenceId} ("${u.title}")`)
            .join(', ')}. Compare dates and provenance across those records before committing your theory.`
        : `Compare the timestamps and provenance requirements across your read exhibits (${proj.availableDossierSummaries
            .slice(0, 2)
            .map((d) => d.evidenceId)
            .join(' vs ')}) and ensure each statutory element has admissible support.`,
      referencedEvidenceIds: unread.slice(0, 2).map((u) => u.evidenceId),
    };
  }

  const client = new OpenAI({ apiKey, timeout: 45_000, maxRetries: 1 });
  const startMs = Date.now();
  const completion = await client.chat.completions.create({
    model: SERVER_CONFIG.models.refereeModel,
    response_format: { type: 'json_object' },
    temperature: 0.4,
    max_completion_tokens: 900,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  });

  const inTok = completion.usage?.prompt_tokens ?? 0;
  const outTok = completion.usage?.completion_tokens ?? 0;
  await recordProviderUsage({
    caseId: params.casePublic.caseId,
    provider: 'openai',
    operation: 'referee_investigative_consultation',
    model: SERVER_CONFIG.models.refereeModel,
    inputTokens: inTok,
    outputTokens: outTok,
    estimatedCostUsd: Number(((inTok * 0.4 + outTok * 1.6) / 1_000_000).toFixed(6)),
    latencyMs: Date.now() - startMs,
  });

  try {
    const parsed = JSON.parse(completion.choices[0]?.message?.content || '{}') as {
      replyText?: string;
      referencedEvidenceIds?: string[];
    };
    const validIds = (parsed.referencedEvidenceIds || []).filter((id) =>
      proj.availableDossierSummaries.some((d) => d.evidenceId === id)
    );
    return {
      replyText:
        parsed.replyText ||
        'Review unread items in your disclosure bundle and verify how each key exhibit will be authenticated in court.',
      referencedEvidenceIds: validIds,
    };
  } catch {
    return {
      replyText:
        'Examine any unread technical or witness records in your dossier and compare timestamps carefully before convening trial.',
      referencedEvidenceIds: [],
    };
  }
}

/**
 * Unlimited Free Procedural & Mechanics Help (Zero consultation deduction!)
 */
export function answerProceduralMechanicsQuestion(question: string, casePublic: CasePublic): string {
  const q = question.toLowerCase();
  if (q.includes('admit') || q.includes('tender') || q.includes('exhibit') || q.includes('foundation')) {
    return `Under Assize Code § 2 & § 3, dossier files are NOT seen by the Judge until tendered and admitted during the Crown Case or Defence Case. Items marked "Agreed Disclosure" can be tendered directly with a brief relevance explanation; items marked "Requires Witness Auth" must be tendered while an authenticating witness is in the Witness Box.`;
  }
  if (q.includes('object') || q.includes('struck') || q.includes('leading')) {
    return `Under Assize Code § 4, leading questions are barred on disputed core facts during Direct Examination of your own witness, but permitted on Cross-Examination of an opposing witness. Speculation outside personal knowledge and misstating the record are objectionable at any time. Sustained objections mark the answer STRUCK and remove it from the Judge's record.`;
  }
  if (q.includes('closing') || q.includes('advocacy')) {
    return `Under Assize Code § 5, Opening and Closing speeches are tagged as ADVOCACY, not evidence. Use your spoken Closing Speech to weave your Admitted Exhibits and Sworn Testimony together against the statutory elements—and review the live transcript to fix any speech-recognition mishearings before locking it.`;
  }
  return [
    `Current Stage: ${casePublic.currentStage} | Your Role: ${casePublic.playerRole}.`,
    ...NEW_ALBION_ASSIZE_RULES.map((r) => `• ${r.codeSection} (${r.title}): ${r.practicalEffect}`),
  ].join('\n');
}

/**
 * Deterministic + Rule-Based Procedural Ruling on Objections (Zero hidden truth access!)
 */
export async function adjudicateCourtroomObjection(params: {
  casePublic: CasePublic;
  raisedBy: 'PLAYER' | 'OPPOSING_COUNSEL';
  ground: ObjectionGround;
  argument: string;
  targetUtteranceText: string;
  examinationMode: 'DIRECT' | 'CROSS' | 'RE_EXAMINATION' | null;
  engine?: VoiceReasoningEngine | string | null;
}): Promise<{ ruling: 'SUSTAINED' | 'OVERRULED'; explanation: string }> {
  const text = params.targetUtteranceText.toLowerCase();

  // Fast deterministic rule checks first
  if (
    params.ground === 'LEADING_ON_DIRECT' &&
    params.examinationMode === 'CROSS'
  ) {
    return {
      ruling: 'OVERRULED',
      explanation: 'Counsel is conducting Cross-Examination; leading questions are expressly permitted under Assize Code § 4.',
    };
  }

  if (
    params.ground === 'LEADING_ON_DIRECT' &&
    params.examinationMode === 'DIRECT' &&
    /(isn't it true|didn't you|you actually|wouldn't you agree|surely you)/i.test(text)
  ) {
    return {
      ruling: 'SUSTAINED',
      explanation: 'Counsel is leading their own witness on a disputed matter in chief contrary to Assize Code § 4. Rephrase as an open question.',
    };
  }

  if (
    params.ground === 'SPECULATION' &&
    /(guess|what was .* thinking|suppose someone else|imagine why he)/i.test(text)
  ) {
    return {
      ruling: 'SUSTAINED',
      explanation: 'Witnesses must testify to personal perception, not conjecture as to another person’s unexpressed state of mind (Assize Code § 4).',
    };
  }

  const objSys =
    'You adjudicate procedural courtroom objections under the New Albion Assize Code based ONLY on the question/statement text, examination mode (DIRECT vs CROSS), and formal rules. Be balanced—sustain genuine rule breaches (leading on direct, pure speculation, badgering, misstating admitted record) and overrule tactical nitpicks. Return JSON: {"ruling":"SUSTAINED"|"OVERRULED","explanation":"1 crisp judicial sentence"}';
  const objPayload = JSON.stringify({
    examinationMode: params.examinationMode,
    raisedBy: params.raisedBy,
    ground: params.ground,
    argument: params.argument,
    targetUtteranceText: params.targetUtteranceText,
  });

  if (
    resolveVoiceReasoningEngine(params.engine) === 'FISH_CLAUDE' &&
    getProviderKey('ANTHROPIC_API_KEY')
  ) {
    try {
      const { parsed } = await callClaudeNonJudgeJson<{
        ruling?: 'SUSTAINED' | 'OVERRULED';
        explanation?: string;
      }>({
        caseId: params.casePublic.caseId,
        operation: 'referee_objection_ruling',
        tier: 'FAST',
        systemPrompt: objSys,
        userPrompt: objPayload,
        maxTokens: 260,
      });
      return {
        ruling: parsed.ruling === 'SUSTAINED' ? 'SUSTAINED' : 'OVERRULED',
        explanation:
          parsed.explanation ||
          'Noted on the record; counsel may proceed strictly within the bounds of Assize Code § 4.',
      };
    } catch {
      // fall through
    }
  }

  const apiKey = getProviderKey('OPENAI_API_KEY');
  if (!apiKey) {
    return {
      ruling: 'OVERRULED',
      explanation: 'The question goes to weight and credibility rather than admissibility; the witness may answer within personal knowledge.',
    };
  }

  try {
    const client = new OpenAI({ apiKey, timeout: 25_000 });
    const resp = await client.chat.completions.create({
      model: SERVER_CONFIG.models.refereeModel,
      response_format: { type: 'json_object' },
      temperature: 0.1,
      max_completion_tokens: 260,
      messages: [
        {
          role: 'system',
          content:
            'You adjudicate procedural courtroom objections under the New Albion Assize Code based ONLY on the question/statement text, examination mode (DIRECT vs CROSS), and formal rules. Be balanced—sustain genuine rule breaches (leading on direct, pure speculation, badgering, misstating admitted record) and overrule tactical nitpicks. Return JSON: {"ruling":"SUSTAINED"|"OVERRULED","explanation":"1 crisp judicial sentence"}',
        },
        {
          role: 'user',
          content: JSON.stringify({
            examinationMode: params.examinationMode,
            raisedBy: params.raisedBy,
            ground: params.ground,
            argument: params.argument,
            targetUtteranceText: params.targetUtteranceText,
          }),
        },
      ],
    });
    const parsed = JSON.parse(resp.choices[0]?.message?.content || '{}') as {
      ruling?: 'SUSTAINED' | 'OVERRULED';
      explanation?: string;
    };
    return {
      ruling: parsed.ruling === 'SUSTAINED' ? 'SUSTAINED' : 'OVERRULED',
      explanation:
        parsed.explanation ||
        'Noted on the record; counsel may proceed strictly within the bounds of Assize Code § 4.',
    };
  } catch {
    return {
      ruling: 'OVERRULED',
      explanation: 'Overruled; the Bench will assess evidentiary weight on the admitted record.',
    };
  }
}

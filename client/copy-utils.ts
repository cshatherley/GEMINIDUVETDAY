/**
 * THE RECORD STANDS — Clipboard Engine, Verbatim Export Formatters & Stage-Direction Renderer
 *
 * Implements:
 * 1. Reliable Android Chrome + Desktop clipboard copy (`navigator.clipboard.writeText`
 *    with `<textarea>` `execCommand('copy')` fallback + accessible fallback modal trigger).
 * 2. Clean, structured plain-text formatters for sharing with an AI co-counsel or notes app:
 *    - Dossier documents & exhibit transcripts (reference ID, title, date, provenance, full pages)
 *    - Complete pre-trial interview records & courtroom transcripts (chronological #1..#N,
 *      speaker names, roles, exhibit references, advocacy/struck markers)
 *    - Individual questions, answers, and Q&A pairs
 *    - Prepared witness question sheets, live witness notes, notebook entries & pinned notes
 *    - Locked judicial verdicts & full post-case performance reports
 * 3. Safe HTML utterance formatter (`renderFormattedUtteranceHtml`) that visually distinguishes
 *    roleplay `*stage directions*` from spoken testimony without altering underlying text.
 */

import {
  sanitizePlayerSubmittedText,
  stripAllStageDirections,
  unwrapJudgmentMarkdownPreservingAllWords,
} from '../src/shared/completion-utils.js';
import { STAGE_LABELS, type AdvocateRole } from '../src/shared/rules.js';
import type {
  CasePublic,
  CharacterCourtRole,
  CharacterPublicProfile,
  EvidenceItemPublic,
  LiveWitnessNoteEntry,
  PlayerAnnotation,
  PostVerdictRevealPublic,
  TranscriptUtterance,
} from '../src/shared/types.js';

function escHtml(s: string | number | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Item #13: Human-friendly British courtroom role labels:
 * - Opposing Counsel reflects their actual side ("Crown Counsel" vs "Defence Counsel").
 * - Neutral experts read "Expert witness — called by the Crown" (or Defence).
 */
export function formatCastRoleDisplay(
  member: {
    courtRole: CharacterCourtRole | string;
    calledBy?: AdvocateRole | 'COURT' | 'NONE';
  },
  caseData?: Pick<CasePublic, 'opposingRole' | 'playerRole'> | null
): string {
  const sideLabel = (s?: AdvocateRole | 'COURT' | 'NONE') =>
    s === 'DEFENCE' ? 'Defence' : s === 'COURT' ? 'Court' : 'Crown';

  switch (member.courtRole) {
    case 'OPPOSING_COUNSEL':
      return (caseData?.opposingRole || 'PROSECUTION') === 'PROSECUTION'
        ? 'Crown Counsel'
        : 'Defence Counsel';
    case 'NEUTRAL_EXPERT_OR_WITNESS':
      return `Expert witness — called by the ${sideLabel(member.calledBy)}`;
    case 'PROSECUTION_WITNESS':
      return 'Witness — called by the Crown';
    case 'DEFENCE_WITNESS':
      return 'Witness — called by the Defence';
    case 'CLIENT_ACCUSED':
      return 'The Accused';
    case 'PRESIDING_JUDGE':
      return 'Presiding Judge';
    case 'REFEREE_CLERK':
      return 'Clerk of Assize';
    default:
      return String(member.courtRole).replace(/_/g, ' ');
  }
}

/**
 * Item #12 & Review Point 1: Renders an utterance safely as HTML.
 * - Never deletes words from player-submitted utterances (`sanitizePlayerSubmittedText` strips `*` only).
 * - Removes physical `*stage directions*` from AI utterances while preserving `**bold**` and `*emphasis*`.
 */
export function renderFormattedUtteranceHtml(rawText: string, speakerRole?: string): string {
  const cleaned =
    speakerRole === 'PLAYER_COUNSEL'
      ? sanitizePlayerSubmittedText(String(rawText ?? ''))
      : speakerRole === 'PRESIDING_JUDGE'
        ? unwrapJudgmentMarkdownPreservingAllWords(String(rawText ?? ''))
        : stripAllStageDirections(String(rawText ?? ''));
  if (!cleaned) return '';
  return escHtml(cleaned).replace(/\n/g, '<br/>');
}

export interface ClipboardCopyOutcome {
  ok: boolean;
  method: 'CLIPBOARD_API' | 'EXEC_COMMAND' | 'FALLBACK_MODAL_REQUIRED';
}

/**
 * Copies text across Android Chrome, iOS Safari, and Desktop browsers.
 * Falls back cleanly to an off-screen `<textarea>` if Permissions-Policy or WebView
 * blocks `navigator.clipboard.writeText`, and signals `FALLBACK_MODAL_REQUIRED`
 * only if both pathways fail.
 */
export async function copyTextToClipboard(text: string): Promise<ClipboardCopyOutcome> {
  if (!text) {
    return { ok: false, method: 'FALLBACK_MODAL_REQUIRED' };
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, method: 'CLIPBOARD_API' };
    } catch {
      // Proceed to synchronous execCommand fallback
    }
  }

  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus({ preventScroll: true });
      ta.select();
      ta.setSelectionRange(0, text.length);
      const copied = document.execCommand('copy');
      document.body.removeChild(ta);
      if (copied) {
        return { ok: true, method: 'EXEC_COMMAND' };
      }
    } catch {
      // Fall through to modal fallback
    }
  }

  return { ok: false, method: 'FALLBACK_MODAL_REQUIRED' };
}

/**
 * Formats a Dossier document or exhibit transcript with full reference metadata and all pages.
 */
export function formatDossierDocumentForCopy(
  doc: EvidenceItemPublic,
  caseTitle?: string
): string {
  const lines: string[] = [
    `=== EXHIBIT ${doc.evidenceId}: ${doc.title} ===`,
    ...(caseTitle ? [`Case: ${caseTitle}`] : []),
    `Reference: ${doc.evidenceId}`,
    `Category: ${doc.category.replace(/_/g, ' ')}`,
    `Date / Timestamp: ${doc.documentDate}`,
    `Source: ${doc.sourceAttribution}`,
    `Provenance: ${doc.provenanceSummary} (${
      doc.authenticityRequirement === 'AGREED_DISCLOSURE'
        ? 'Agreed Disclosure'
        : 'Requires Witness Authentication on Stand'
    })`,
    `Court Status: ${doc.exhibitStatus}${doc.exclusionReason ? ` (${doc.exclusionReason})` : ''}`,
  ];

  if (doc.imageCaption) {
    lines.push(`Visual Plate Caption: ${doc.imageCaption}`);
  }
  if (doc.audioUrl) {
    lines.push(
      `Recorded Audio Exhibit: Yes${doc.audioDurationSec ? ` (~${Math.round(doc.audioDurationSec)}s)` : ''}`
    );
  }
  if (doc.summary) {
    lines.push(`Summary: ${doc.summary}`);
  }

  lines.push('----------------------------------------');

  const totalPages = Math.max(1, doc.pages.length);
  if (doc.pages.length === 0) {
    lines.push(doc.summary || '(No page text)');
  } else {
    doc.pages.forEach((p, idx) => {
      if (totalPages > 1) {
        lines.push(`[Page ${p.pageNumber || idx + 1} of ${totalPages}]`);
      }
      if (p.heading) {
        lines.push(p.heading);
      }
      lines.push(p.body.trim());
      if (idx < doc.pages.length - 1) {
        lines.push('');
      }
    });
  }

  return lines.join('\n');
}

function formatUtteranceLineBlock(u: TranscriptUtterance): string {
  const flags: string[] = [];
  if (u.isAdvocacyOnly) flags.push('ADVOCACY');
  if (u.struckFromRecord) flags.push(`STRUCK${u.strikeReason ? `: ${u.strikeReason}` : ''}`);
  if (u.sttCorrected) flags.push('STT-CORRECTED');

  const exTag =
    u.referencedEvidenceIds && u.referencedEvidenceIds.length > 0
      ? ` [Exhibits: ${u.referencedEvidenceIds.join(', ')}]`
      : '';
  const flagTag = flags.length > 0 ? ` [${flags.join(' | ')}]` : '';
  const timeTag = (() => {
    if (!u.timestamp) return '';
    try {
      return ` (${new Date(u.timestamp).toISOString().slice(11, 19)} UTC)`;
    } catch {
      return '';
    }
  })();

  return `[Turn #${u.sequenceNumber}]${timeTag} ${u.speakerName}${flagTag}${exTag}:\n${u.text.trim()}`;
}

/**
 * Formats a complete pre-trial interview or courtroom transcript in strict chronological order.
 */
export function formatFullTranscriptForCopy(params: {
  heading: string;
  caseTitle: string;
  docketRef?: string;
  participantLine?: string;
  utterances: TranscriptUtterance[];
}): string {
  const ordered = [...params.utterances].sort(
    (a, b) => a.sequenceNumber - b.sequenceNumber
  );

  const lines: string[] = [
    `=== ${params.heading} ===`,
    `Case: ${params.caseTitle}${params.docketRef ? ` (${params.docketRef})` : ''}`,
    ...(params.participantLine ? [params.participantLine] : []),
    `Recorded Turns: ${ordered.length} (Chronological Order #1 -> #${ordered[ordered.length - 1]?.sequenceNumber ?? 0})`,
    '----------------------------------------',
  ];

  if (ordered.length === 0) {
    lines.push('(No recorded turns yet.)');
  } else {
    ordered.forEach((u, idx) => {
      lines.push(formatUtteranceLineBlock(u));
      if (idx < ordered.length - 1) {
        lines.push('');
      }
    });
  }

  return lines.join('\n');
}

/**
 * Formats an individual question, answer, or contiguous Q&A exchange for 1-tap sharing.
 */
export function formatSingleUtteranceForCopy(params: {
  utterance: TranscriptUtterance;
  allUtterances?: TranscriptUtterance[];
  includePrecedingQuestion?: boolean;
  caseTitle?: string;
  contextLabel?: string;
}): string {
  const { utterance, allUtterances, includePrecedingQuestion, caseTitle, contextLabel } = params;
  const headerParts: string[] = [];
  if (caseTitle) headerParts.push(caseTitle);
  if (contextLabel) headerParts.push(contextLabel);
  else if (utterance.stage) headerParts.push(STAGE_LABELS[utterance.stage] || utterance.stage);

  const blocks: string[] = [];
  if (headerParts.length > 0) {
    blocks.push(`--- ${headerParts.join(' · ')} ---`);
  }

  if (includePrecedingQuestion && allUtterances && utterance.speakerRole !== 'PLAYER_COUNSEL') {
    const ordered = [...allUtterances].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
    const idx = ordered.findIndex((item) => item.utteranceId === utterance.utteranceId);
    const prev = idx > 0 ? ordered[idx - 1] : undefined;
    if (prev && prev.speakerRole === 'PLAYER_COUNSEL') {
      blocks.push(formatUtteranceLineBlock(prev));
      blocks.push('');
    }
  }

  blocks.push(formatUtteranceLineBlock(utterance));
  return blocks.join('\n');
}

/**
 * Formats a witness's prepared question checklist (Interview Sheet, Court Sheet, or both).
 */
export function formatWitnessQuestionSheetForCopy(
  c: CasePublic,
  targetChar: CharacterPublicProfile,
  scope: 'INTERVIEW' | 'COURT' | 'BOTH' = 'BOTH'
): string {
  const allForChar = (c.notebook.witnessQuestions || []).filter(
    (q) => q.characterId === targetChar.characterId
  );
  const questions =
    scope === 'BOTH'
      ? allForChar
      : allForChar.filter((q) => (q.questionScope || 'INTERVIEW') === scope);
  const askedCount = questions.filter((q) => q.asked).length;
  const scopeTitle =
    scope === 'COURT'
      ? 'COURT EXAMINATION QUESTION SHEET'
      : scope === 'INTERVIEW'
        ? 'PRE-TRIAL INTERVIEW QUESTION SHEET'
        : 'PREPARED QUESTION SHEETS (INTERVIEW & COURT)';
  const lines: string[] = [
    `=== ${scopeTitle}: ${targetChar.fullName} ===`,
    `Case: ${c.caseTitle}${c.caseReferenceCode ? ` (${c.caseReferenceCode})` : ''}`,
    `Role: ${targetChar.titleOrOccupation} (${formatCastRoleDisplay(targetChar, c)})`,
    `Progress: ${askedCount}/${questions.length} asked`,
    '----------------------------------------',
  ];

  const hasMultipleScopes =
    new Set(allForChar.map((q) => q.questionScope || 'INTERVIEW')).size > 1;

  if (questions.length === 0) {
    lines.push('(No prepared questions saved on this sheet.)');
  } else {
    questions.forEach((q, idx) => {
      const box = q.asked ? '[✓]' : '[ ]';
      const tag =
        scope === 'BOTH' && hasMultipleScopes
          ? ` [${(q.questionScope || 'INTERVIEW') === 'COURT' ? 'COURT' : 'INTERVIEW'}]`
          : '';
      const ex = q.linkedEvidenceId ? ` [Ref: ${q.linkedEvidenceId}]` : '';
      lines.push(`${box} Q${idx + 1}${tag}${ex}: ${q.questionText.trim()}`);
    });
  }

  const freeform = c.notebook.witnessFreeformScratchpad?.[targetChar.characterId]?.trim();
  if (freeform) {
    lines.push('');
    lines.push('--- Continuous Rough Pad ---');
    lines.push(freeform);
  }

  return lines.join('\n');
}

export function formatPinnedNoteForCopy(
  an: PlayerAnnotation,
  doc?: EvidenceItemPublic,
  caseTitle?: string
): string {
  const lines: string[] = [
    `[${an.evidenceId}${doc ? ` — ${doc.title}` : ''}]${an.argumentTag ? ` (${an.argumentTag})` : ''}`,
  ];
  if (caseTitle || doc?.documentDate) {
    lines.push(
      [caseTitle ? `Case: ${caseTitle}` : '', doc?.documentDate ? `Date: ${doc.documentDate}` : '']
        .filter(Boolean)
        .join(' · ')
    );
  }
  if (an.quoteText) {
    lines.push(`Quote: "${an.quoteText.trim()}"`);
  }
  lines.push(`Note: ${an.noteText.trim()}`);
  return lines.join('\n');
}

export function formatAllPinnedNotesForCopy(c: CasePublic): string {
  const annotations = c.notebook.annotations || [];
  const lines: string[] = [
    `=== PINNED EVIDENCE NOTES (${annotations.length}) ===`,
    `Case: ${c.caseTitle}${c.caseReferenceCode ? ` (${c.caseReferenceCode})` : ''}`,
    '----------------------------------------',
  ];
  if (annotations.length === 0) {
    lines.push('(No pinned evidence notes saved.)');
  } else {
    annotations.forEach((an, idx) => {
      const doc = c.dossier.find((d) => d.evidenceId === an.evidenceId);
      lines.push(formatPinnedNoteForCopy(an, doc));
      if (idx < annotations.length - 1) lines.push('');
    });
  }
  return lines.join('\n');
}

export function formatLiveNotesForCopy(
  c: CasePublic,
  notes: LiveWitnessNoteEntry[],
  scopeLabel: string,
  freeformPad?: string
): string {
  const lines: string[] = [
    `=== LIVE INTERVIEW OBSERVATIONS (${scopeLabel}) ===`,
    `Case: ${c.caseTitle}${c.caseReferenceCode ? ` (${c.caseReferenceCode})` : ''}`,
    '----------------------------------------',
  ];

  if (freeformPad && freeformPad.trim()) {
    lines.push('Continuous Rough Pad:');
    lines.push(freeformPad.trim());
    lines.push('----------------------------------------');
  }

  if (notes.length === 0) {
    lines.push('(No timestamped live observations jotted.)');
  } else {
    notes.forEach((n, idx) => {
      const flag = n.flaggedAsContradiction ? ' [CONTRADICTION]' : '';
      const ex = n.linkedEvidenceId ? ` [Ref: ${n.linkedEvidenceId}]` : '';
      lines.push(`• ${n.characterName} (${n.stageLabel})${flag}${ex}: ${n.text.trim()}`);
      if (idx < notes.length - 1) lines.push('');
    });
  }
  return lines.join('\n');
}

export function formatFullNotebookForCopy(c: CasePublic): string {
  const lines: string[] = [
    `=== PRIVATE COUNSEL NOTEBOOK: ${c.caseTitle} ===`,
    `Role: ${c.playerRole} Counsel${c.caseReferenceCode ? ` · Docket Ref: ${c.caseReferenceCode}` : ''}`,
    `Stage: ${STAGE_LABELS[c.currentStage]}`,
    '========================================',
    '',
    '1. WORKING CASE THEORY & CONTRADICTIONS',
    c.notebook.caseTheorySummary?.trim() || '(None entered yet.)',
    '',
    '2. CLOSING SPEECH OUTLINE',
    c.notebook.closingPrepNotes?.trim() || '(None entered yet.)',
    '',
    `3. PROPOSED TIMELINE HYPOTHESIS (${c.notebook.timelineEntries.length})`,
  ];

  if (c.notebook.timelineEntries.length === 0) {
    lines.push('(No timeline anchors pinned yet.)');
  } else {
    c.notebook.timelineEntries.forEach((te) => {
      lines.push(`• ${te.inWorldTime} — ${te.description}`);
    });
  }

  lines.push('');
  lines.push(`4. PINNED EXHIBIT NOTES (${c.notebook.annotations.length})`);
  if (c.notebook.annotations.length === 0) {
    lines.push('(No pinned exhibit notes.)');
  } else {
    c.notebook.annotations.forEach((an, idx) => {
      const doc = c.dossier.find((d) => d.evidenceId === an.evidenceId);
      lines.push(formatPinnedNoteForCopy(an, doc));
      if (idx < c.notebook.annotations.length - 1) lines.push('');
    });
  }

  const allQs = c.notebook.witnessQuestions || [];
  if (allQs.length > 0) {
    lines.push('');
    lines.push(`5. PREPARED WITNESS QUESTIONS (${allQs.length})`);
    for (const member of c.cast) {
      const mqs = allQs.filter((q) => q.characterId === member.characterId);
      if (mqs.length === 0) continue;
      lines.push(`--- ${member.fullName} (${mqs.filter((q) => q.asked).length}/${mqs.length} asked) ---`);
      mqs.forEach((q, idx) => {
        lines.push(
          `${q.asked ? '[✓]' : '[ ]'} Q${idx + 1}${q.linkedEvidenceId ? ` [${q.linkedEvidenceId}]` : ''}: ${q.questionText}`
        );
      });
    }
  }

  const allLive = c.notebook.liveWitnessNotes || [];
  if (allLive.length > 0) {
    lines.push('');
    lines.push(`6. LIVE INTERVIEW NOTES (${allLive.length})`);
    allLive.forEach((n) => {
      lines.push(
        `• ${n.characterName} (${n.stageLabel})${n.flaggedAsContradiction ? ' [CONTRADICTION]' : ''}${n.linkedEvidenceId ? ` [${n.linkedEvidenceId}]` : ''}: ${n.text}`
      );
    });
  }

  return lines.join('\n');
}

export function formatJudgmentAndVerdictForCopy(c: CasePublic): string {
  const v = c.verdict;
  if (!v) return `${c.caseTitle}: Verdict not yet delivered.`;

  const lines: string[] = [
    `=== IN THE HIGH COURT OF ASSIZE OF NEW ALBION ===`,
    `Case: ${c.caseTitle}${c.caseReferenceCode ? ` (${c.caseReferenceCode})` : ''}`,
    `Indictment: ${c.indictmentCharge}`,
    v.provider && v.model
      ? `Presiding Judge: ${v.presidingJudgeName} [${v.provider.toUpperCase()} · ${v.model}]`
      : `Presiding Judge: ${v.presidingJudgeName}`,
    `VERDICT: ${v.verdict.replace(/_/g, ' ')} (${v.playerSucceeded ? 'COUNSEL SUCCEEDED' : 'COUNSEL DEFEATED'})`,
    `Burden & Standard Applied: ${v.burdenAndStandardApplied}`,
    `Headline: ${v.headlineSummary}`,
    '----------------------------------------',
    'FULL WRITTEN JUDGMENT:',
    v.fullWrittenJudgment.trim(),
    '----------------------------------------',
    'ACCEPTED FACTS ON THE ADMITTED RECORD:',
    ...(v.acceptedFacts.length
      ? v.acceptedFacts.map((f) => `• ${f}`)
      : ['• (None enumerated)']),
    '',
    'UNRESOLVED DOUBTS / REJECTED SUBMISSIONS:',
    ...(v.unresolvedOrRejectedPoints.length
      ? v.unresolvedOrRejectedPoints.map((p) => `• ${p}`)
      : ['• (None enumerated)']),
    '',
    'CITED ADMITTED RECORD WEIGHT:',
    ...v.evidentiaryWeightAnalysis.map(
      (cite) => `• [${cite.itemType} ${cite.itemId}]: ${cite.significance}`
    ),
    '',
    `Court Record SHA-256: ${v.inputRecordHash}`,
  ];

  return lines.join('\n');
}

export function formatPostCaseReportForCopy(
  c: CasePublic,
  rev: PostVerdictRevealPublic
): string {
  const sc = rev.performanceScorecard;
  const lines: string[] = [
    formatJudgmentAndVerdictForCopy(c),
    '',
    '========================================',
    '=== POST-TRIAL PERFORMANCE & UNSEALED GROUND TRUTH ===',
    `Verdict vs. Truth Outcome: ${rev.verdictVsTruthOutcome.replace(/_/g, ' ')}`,
    `Actual Accused Guilt: ${rev.actualAccusedGuilt.replace(/_/g, ' ')}`,
  ];

  if (sc) {
    lines.push(
      `Legal Craft Score: ${sc.overallScore}/${sc.maxScore} (${sc.honorificGrade})`
    );
    lines.push(`Methodology: ${sc.scoringMethodologySummary}`);
    lines.push(`Verdict Independence: ${sc.verdictIndependenceExplanation}`);
    lines.push('');
    lines.push('DIMENSIONS:');
    sc.dimensions.forEach((d) => {
      lines.push(`• ${d.label}: ${d.earnedPoints}/${d.maxPoints} — ${d.assessmentSummary}`);
    });
    lines.push('');
    lines.push('WHAT YOU DID WELL:');
    sc.whatPlayerDidWell.forEach((w) => lines.push(`+ ${w}`));
    lines.push('');
    lines.push('WHERE MISTAKES WERE MADE:');
    sc.wherePlayerMadeMistakes.forEach((m) => lines.push(`- ${m}`));
    if (sc.missedEvidence.length > 0) {
      lines.push('');
      lines.push('MISSED OR UNADMITTED CORE EXHIBITS:');
      sc.missedEvidence.forEach((me) =>
        lines.push(`• ${me.evidenceId} (${me.title}) [${me.statusAtClose}]: ${me.whyItMattered}`)
      );
    }
    if (sc.missedContradictions.length > 0) {
      lines.push('');
      lines.push('MISSED CONTRADICTIONS:');
      sc.missedContradictions.forEach((mc) =>
        lines.push(`• ${mc.contradictionTitle} (${mc.anchorsInvolved.join(', ')}): ${mc.explanation}`)
      );
    }
    if (sc.missedQuestioningOpportunities.length > 0) {
      lines.push('');
      lines.push('MISSED QUESTIONING OPPORTUNITIES:');
      sc.missedQuestioningOpportunities.forEach((mq) =>
        lines.push(`• ${mq.characterName} (${mq.courtRole}): ${mq.opportunityDescription}`)
      );
    }
  }

  lines.push('');
  lines.push('WHAT OBJECTIVELY HAPPENED:');
  lines.push(rev.objectiveNarrativeSummary.trim());
  lines.push('');
  lines.push('CANONICAL OBJECTIVE TIMELINE:');
  rev.canonicalTimeline.forEach((ct) => {
    lines.push(
      `• ${ct.time} [${ct.wasProvenInCourt ? 'Proven' : 'Unproven'}]: ${ct.whatActuallyHappened}`
    );
  });

  lines.push('');
  lines.push('WHERE COURT RECORD DIFFERED FROM TRUTH:');
  rev.whereCourtDifferedFromTruth.forEach((w) => lines.push(`• ${w}`));

  lines.push('');
  lines.push('WITNESS EPISTEMIC BREAKDOWN:');
  rev.witnessTruthBreakdown.forEach((wb) => {
    lines.push(
      `--- ${wb.characterName} [${wb.wereTheyDeceptiveOrMistaken}] ---\nHandling: ${wb.howPlayerHandledThem}\nSummary: ${wb.whatTheyHidOrMistook}`
    );
  });

  return lines.join('\n');
}

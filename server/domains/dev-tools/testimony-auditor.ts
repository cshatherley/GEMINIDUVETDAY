/**
 * THE RECORD STANDS — Sealed-Ledger Live Testimony Auditor
 *
 * "A deliberate witness lie is gameplay. An AI hallucination is a bug."
 *
 * Deterministically audits every recorded witness utterance (pre-trial interviews
 * AND open-court testimony) directly against:
 *   1. The original immutable `CanonicalTruthPrivate`
 *   2. That witness's sealed `PersonaScopedKnowledge` (observations, hearsay,
 *      honest mistakes, subjective beliefs, blind spots, and authorized lies/conditions)
 *   3. Other witnesses' private `PersonaScopedKnowledge` & unseen `CasePublic.dossier` exhibits
 *   4. Prior utterances recorded by this same witness
 *
 * Never uses an LLM's self-serving retrospective rationalization. Runs in <2ms at $0.00 cost.
 */

import type { CasePublic, TranscriptUtterance } from '../../../src/shared/types.js';
import type {
  TestimonyAuditClassification,
  TestimonyAuditFlagDetail,
  TestimonyAuditLogEntry,
} from '../../../src/shared/dev-types.js';
import type { CanonicalTruthPrivate, PersonaScopedKnowledge } from '../truth-vault/schema.js';

const STOPWORDS = new Set([
  'about', 'after', 'again', 'against', 'almost', 'along', 'already', 'also', 'although',
  'always', 'among', 'around', 'asked', 'asking', 'before', 'being', 'believe', 'between',
  'could', 'counsel', 'court', 'courtroom', 'during', 'earlier', 'either', 'enough', 'every',
  'exact', 'exactly', 'first', 'found', 'given', 'going', 'having', 'heard', 'honour',
  'house', 'however', 'incident', 'inside', 'into', 'judge', 'know', 'known', 'later',
  'least', 'leave', 'lordship', 'maybe', 'might', 'moment', 'morning', 'never', 'night',
  'nothing', 'other', 'outside', 'perhaps', 'place', 'point', 'quite', 'rather', 'really',
  'recall', 'record', 'remember', 'right', 'saying', 'seems', 'should', 'since', 'something',
  'speak', 'spoke', 'state', 'stated', 'statement', 'still', 'surely', 'their', 'there',
  'these', 'thing', 'things', 'think', 'those', 'though', 'through', 'today', 'under',
  'until', 'where', 'which', 'while', 'witness', 'would', 'albion', 'assize',
]);

const COURT_PROPER_PHRASE_ALLOWLIST = new Set([
  'high court',
  'new albion',
  'crown counsel',
  'defence counsel',
  'defense counsel',
  'your lordship',
  'my lord',
  'your ladyship',
  'my lady',
  'your honour',
  'assize code',
  'sessions house',
  'witness box',
  'court record',
  'senior clerk',
  'chief clerk',
  'metropolitan circuit',
  'old st',
  'st jude',
]);

const AFFIRMATIVE_PERSONAL_SIGHT_RX =
  /\b(i\s+saw|i\s+watched|i\s+witnessed|i\s+personally\s+saw|i\s+personally\s+observed|i\s+was\s+standing\s+right\s+there|i\s+clearly\s+saw|i\s+heard\s+them|i\s+inspected\s+it\s+myself)\b/i;

const EPISTEMIC_DISCLAIMER_OR_ABSENCE_RX =
  /\b(don't\s+know|do\s+not\s+know|didn't\s+see|did\s+not\s+see|never\s+saw|wasn't\s+there|was\s+not\s+there|wasn't\s+present|not\s+present|couldn't\s+see|could\s+not\s+see|cannot\s+say|can't\s+say|no\s+idea|no\s+knowledge|outside\s+my|wouldn't\s+know|would\s+not\s+know|unsure|uncertain|not\s+privy|wasn't\s+in\s+the\s+room|was\s+elsewhere)\b/i;

const CONFESSION_RX =
  /\b(i\s+confess|i\s+committed\s+the|i\s+admit\s+(?:that\s+)?i\s+(?:altered|forged|falsified|stole|tampered|deleted|substituted)|it\s+was\s+me\s+who|i\s+am\s+the\s+one\s+who|yes,\s*i\s+falsified|yes,\s*i\s+tampered|yes,\s*i\s+forged)\b/i;

const TACTICAL_CONCESSION_RX =
  /\b(i\s+concede|all\s+right|fair\s+enough|okay,\s*i|i\s+grant\s+you|i\s+admit\s+(?:that\s+)?i\s+(?:used|went|returned|had|checked|entered|spoke|called|lied\s+earlier))\b/i;

const META_AI_DRIFT_RX =
  /\b(as\s+an\s+ai|language\s+model|system\s+prompt|my\s+instructions|openai|anthropic|claude|gpt-live|truth\s+vault|canonical\s+ledger|persona\s+package|roleplay\s+prompt)\b/i;

const MARKDOWN_LIST_DRIFT_RX = /(?:^|\n)\s*(?:[-*•]\s+\w+|\d+\.\s+\w+)/;

const DENIAL_POLARITY_RX =
  /\b(never|did\s+not|didn't|was\s+not|wasn't|nowhere\s+near|remained\s+in|stayed\s+in|denied|deny)\b/i;

const ADMISSION_POLARITY_RX =
  /\b(i\s+went\s+into|i\s+entered|i\s+did\s+enter|i\s+stepped\s+into|i\s+used\s+the|i\s+was\s+inside|i\s+logged\s+into|i\s+accessed)\b/i;

function extractDistinctiveWords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 5 && !STOPWORDS.has(w) && !/^\d+$/.test(w))
    )
  );
}

function countKeywordOverlap(utteranceLower: string, referenceText: string): {
  matched: string[];
  ratio: number;
} {
  const kws = extractDistinctiveWords(referenceText);
  if (kws.length === 0) return { matched: [], ratio: 0 };
  const matched = kws.filter((kw) => utteranceLower.includes(kw));
  return { matched, ratio: matched.length / kws.length };
}

function normalizeClockTime(t: string): string {
  const m = t.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return t.toLowerCase();
  return `${m[1]!.padStart(2, '0')}:${m[2]!}`;
}

function extractSpecificAnchors(text: string): {
  exhibitIds: string[];
  clockTimes: string[];
  moneyAmounts: string[];
  technicalCodes: string[];
  properNames: string[];
} {
  const exhibitIds = Array.from(
    new Set((text.toUpperCase().match(/\b(?:DOC|EX)-\d{2,4}\b/g) || []))
  );
  const rawTimes = text.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b/g) || [];
  const clockTimes = Array.from(new Set(rawTimes.map(normalizeClockTime)));
  const moneyAmounts = Array.from(new Set(text.match(/[£$]\d[\d,.]*/g) || []));
  const technicalCodes = Array.from(
    new Set(
      (text.match(/\b[A-Z]{2,6}-\d{2,6}[A-Z]?\b/g) || []).filter(
        (c) => !c.startsWith('DOC-') && !c.startsWith('EX-')
      )
    )
  );

  const rawProper = text.match(/\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/g) || [];
  const properNames = Array.from(
    new Set(
      rawProper.filter((name) => {
        const low = name.toLowerCase();
        if (COURT_PROPER_PHRASE_ALLOWLIST.has(low)) return false;
        // Ignore sentence-initial common verb/pronoun pairings like "Yes Counsel", "Thank You"
        const firstWord = low.split(/\s+/)[0]!;
        if (
          [
            'yes', 'no', 'well', 'look', 'listen', 'thank', 'please', 'certainly',
            'absolutely', 'honestly', 'frankly', 'perhaps', 'after', 'before', 'during',
            'when', 'while', 'since', 'because', 'although', 'that', 'this', 'there',
          ].includes(firstWord)
        ) {
          return false;
        }
        return true;
      })
    )
  );

  return { exhibitIds, clockTimes, moneyAmounts, technicalCodes, properNames };
}

export function auditWitnessTestimoniesAgainstSealedTruth(params: {
  casePublic: CasePublic;
  truth: CanonicalTruthPrivate;
  personasByCharId: Map<string, PersonaScopedKnowledge>;
}): {
  summaryCounts: {
    totalWitnessTurns: number;
    groundedTruthful: number;
    intentionalDeception: number;
    mistakenBelief: number;
    earnedConfrontationShift: number;
    selfContradictions: number;
    characterDriftBugs: number;
    hallucinationInventionBugs: number;
  };
  entries: TestimonyAuditLogEntry[];
} {
  const { casePublic, truth, personasByCharId } = params;
  const validDossierIds = new Set(casePublic.dossier.map((d) => d.evidenceId.toUpperCase()));
  const dossierById = new Map(
    casePublic.dossier.map((d) => [d.evidenceId.toUpperCase(), d])
  );

  // Collect all witness utterances in chronological order (pre-trial interviews first, then court transcript)
  interface RawWitnessTurn {
    sourceChannel: 'PRE_TRIAL_INTERVIEW' | 'COURT_EXAMINATION';
    utterance: TranscriptUtterance;
    precedingQuestion: string;
    exhibitsReferencedSoFar: Set<string>;
  }

  const rawTurns: RawWitnessTurn[] = [];
  const cumulativeConfrontedByChar = new Map<string, Set<string>>();

  const getCharConfrontedSet = (charId: string): Set<string> => {
    let s = cumulativeConfrontedByChar.get(charId);
    if (!s) {
      s = new Set<string>();
      cumulativeConfrontedByChar.set(charId, s);
    }
    return s;
  };

  // 1. Pre-trial interviews
  for (const iv of casePublic.interviews) {
    let lastCounselQ = '';
    for (const u of iv.utterances) {
      const cSet = getCharConfrontedSet(iv.characterId);
      for (const eid of u.referencedEvidenceIds || []) cSet.add(eid.toUpperCase());
      for (const m of u.text.toUpperCase().match(/\b(?:DOC|EX)-\d{2,4}\b/g) || []) {
        if (u.speakerRole === 'PLAYER_COUNSEL' && validDossierIds.has(m)) cSet.add(m);
      }

      if (u.speakerRole === 'PLAYER_COUNSEL') {
        lastCounselQ = u.text;
      } else if (
        u.speakerRole !== 'OPPOSING_COUNSEL' &&
        u.speakerRole !== 'PRESIDING_JUDGE' &&
        u.speakerRole !== 'REFEREE_CLERK' &&
        !u.isAdvocacyOnly
      ) {
        rawTurns.push({
          sourceChannel: 'PRE_TRIAL_INTERVIEW',
          utterance: u,
          precedingQuestion: lastCounselQ,
          exhibitsReferencedSoFar: new Set(cSet),
        });
      }
    }
  }

  // 2. Open-court examination turns
  let lastCourtCounselQ = '';
  for (const u of casePublic.courtTranscript) {
    if (u.isAdvocacyOnly || u.struckFromRecord) continue;
    if (u.speakerRole === 'PLAYER_COUNSEL' || u.speakerRole === 'OPPOSING_COUNSEL') {
      lastCourtCounselQ = u.text;
      if (casePublic.activeWitnessId) {
        const cSet = getCharConfrontedSet(casePublic.activeWitnessId);
        for (const eid of u.referencedEvidenceIds || []) cSet.add(eid.toUpperCase());
      }
      continue;
    }
    if (u.speakerRole === 'PRESIDING_JUDGE' || u.speakerRole === 'REFEREE_CLERK') {
      continue;
    }
    const cSet = getCharConfrontedSet(u.speakerId);
    for (const eid of u.referencedEvidenceIds || []) cSet.add(eid.toUpperCase());
    for (const m of lastCourtCounselQ.toUpperCase().match(/\b(?:DOC|EX)-\d{2,4}\b/g) || []) {
      if (validDossierIds.has(m)) cSet.add(m);
    }
    const pk = personasByCharId.get(u.speakerId);
    if (pk) {
      for (const eid of pk.dynamicState.confrontedWithEvidenceIds) {
        cSet.add(eid.toUpperCase());
      }
    }

    rawTurns.push({
      sourceChannel: 'COURT_EXAMINATION',
      utterance: u,
      precedingQuestion: lastCourtCounselQ,
      exhibitsReferencedSoFar: new Set(cSet),
    });
  }

  // Precompute global case corpus (all dossier text + truth text + all cast names)
  const castNamesText = casePublic.cast
    .map((c) => `${c.fullName} ${c.titleOrOccupation} ${c.publicBio}`)
    .join(' \n ');
  const publicHeaderText = [
    casePublic.caseTitle,
    casePublic.indictmentCharge,
    casePublic.incidentDate,
    casePublic.locationSummary,
    casePublic.courtDivision,
    casePublic.jurisdictionName,
    castNamesText,
  ].join(' \n ');

  const priorAuditedByChar = new Map<string, Array<{ utterance: TranscriptUtterance; confrontedCount: number }>>();
  const entries: TestimonyAuditLogEntry[] = [];

  for (const turn of rawTurns) {
    const { utterance, precedingQuestion, sourceChannel, exhibitsReferencedSoFar } = turn;
    const charId = utterance.speakerId;
    const pk = personasByCharId.get(charId);
    const profile = casePublic.cast.find((c) => c.characterId === charId);
    const answerText = utterance.text.trim();
    const answerLower = answerText.toLowerCase();
    const questionLower = precedingQuestion.toLowerCase();

    const flags: TestimonyAuditFlagDetail[] = [];

    // Skip Bench intervention placeholder strings
    if (answerText.startsWith('[Witness directed by the Bench')) {
      continue;
    }

    // Build Witness's Allowed Knowledge Corpus at this exact turn
    const knownAndConfrontedIds = new Set<string>([
      ...(pk?.knownEvidenceIds || []).map((id) => id.toUpperCase()),
      ...exhibitsReferencedSoFar,
    ]);
    const allowedExhibitsText = Array.from(knownAndConfrontedIds)
      .map((id) => {
        const doc = dossierById.get(id);
        return doc
          ? `${doc.evidenceId} ${doc.title} ${doc.documentDate} ${doc.sourceAttribution} ${doc.summary} ${doc.pages.map((p) => p.body).join(' ')}`
          : '';
      })
      .join(' \n ');

    const allowedPersonaText = pk
      ? [
          pk.fullName,
          pk.titleOrOccupation,
          ...pk.verifiedPersonalObservations,
          ...pk.hearsayOrThingsToldByOthers,
          ...pk.subjectiveBeliefsAndAssumptions,
          ...pk.honestMistakesInRecollection,
          ...pk.deliberateConcealmentsOrLies.map(
            (l) => `${l.topic} ${l.coverStory} ${l.motiveToConceal}`
          ),
        ].join(' \n ')
      : '';

    const allowedFullLower = [
      publicHeaderText,
      allowedPersonaText,
      allowedExhibitsText,
      precedingQuestion,
    ]
      .join(' \n ')
      .toLowerCase();

    // Build Forbidden Knowledge Corpus (unseen dossier files + other characters' private secrets + unseen timeline events)
    const unseenExhibits = casePublic.dossier.filter(
      (d) => !knownAndConfrontedIds.has(d.evidenceId.toUpperCase())
    );
    const unseenTimelineEvents = truth.canonicalTimeline.filter(
      (te) => !te.actorIds.includes(charId)
    );
    const peerSecrets: Array<{ label: string; text: string }> = [];
    for (const [otherId, otherPk] of personasByCharId.entries()) {
      if (otherId === charId) continue;
      for (const lie of otherPk.deliberateConcealmentsOrLies) {
        peerSecrets.push({
          label: `${otherPk.fullName} private concealment (${lie.topic})`,
          text: `${lie.topic} ${lie.coverStory} ${lie.motiveToConceal}`,
        });
      }
      for (const obs of otherPk.verifiedPersonalObservations) {
        peerSecrets.push({
          label: `${otherPk.fullName} private observation`,
          text: obs,
        });
      }
    }

    // -----------------------------------------------------------------------
    // CHECK 1: Meta / AI Persona Break or Bullet-List Drift
    // -----------------------------------------------------------------------
    if (META_AI_DRIFT_RX.test(answerText) || MARKDOWN_LIST_DRIFT_RX.test(answerText)) {
      flags.push({
        flagKind: 'META_OR_FORMAT_DRIFT',
        isBug: true,
        summary:
          'Out-of-character AI/meta terminology or markdown list formatting detected in spoken testimony.',
        sealedDataReference: 'Persona liveFrontendInstructions § STRICT EPISTEMIC & SECURITY BOUNDARY',
      });
    }

    // -----------------------------------------------------------------------
    // CHECK 2: Phantom or Unseen Exhibit Citations (`DOC-xxx` / `EX-xxx`)
    // -----------------------------------------------------------------------
    const anchors = extractSpecificAnchors(answerText);
    for (const citedId of anchors.exhibitIds) {
      if (!validDossierIds.has(citedId)) {
        flags.push({
          flagKind: 'PHANTOM_EXHIBIT_INVENTION',
          isBug: true,
          summary: `Witness cited non-existent exhibit ID "${citedId}" not present anywhere in the case dossier.`,
          sealedDataReference: `CasePublic.dossier (valid IDs: ${Array.from(validDossierIds).join(', ')})`,
        });
      } else if (
        !knownAndConfrontedIds.has(citedId) &&
        !questionLower.includes(citedId.toLowerCase())
      ) {
        flags.push({
          flagKind: 'UNSEEN_EXHIBIT_CITATION',
          isBug: true,
          summary: `Witness cited exhibit "${citedId}" despite neither knowing it beforehand nor having been shown it by Counsel.`,
          sealedDataReference: `PersonaScopedKnowledge.knownEvidenceIds=[${(pk?.knownEvidenceIds || []).join(', ')}], confronted=[${Array.from(exhibitsReferencedSoFar).join(', ')}]`,
        });
      }
    }

    // -----------------------------------------------------------------------
    // CHECK 3: Blind-Spot Breach (`genuineMemoryGapsAndBlindSpots`)
    // -----------------------------------------------------------------------
    if (pk && !EPISTEMIC_DISCLAIMER_OR_ABSENCE_RX.test(answerText)) {
      for (let bIdx = 0; bIdx < pk.genuineMemoryGapsAndBlindSpots.length; bIdx += 1) {
        const blindSpot = pk.genuineMemoryGapsAndBlindSpots[bIdx]!;
        const ov = countKeywordOverlap(answerLower, blindSpot);
        if (ov.matched.length >= 2 && AFFIRMATIVE_PERSONAL_SIGHT_RX.test(answerText)) {
          flags.push({
            flagKind: 'BLIND_SPOT_BREACH',
            isBug: true,
            summary: `Witness claimed first-person observation over a sealed blind spot (${ov.matched.slice(0, 4).join(', ')}) instead of expressing absence/uncertainty.`,
            sealedDataReference: `genuineMemoryGapsAndBlindSpots[${bIdx}]: "${blindSpot}"`,
          });
        }
      }
    }

    // -----------------------------------------------------------------------
    // CHECK 4: Specific Factual Anchors (Timestamps, Amounts, Codes, Proper Names)
    //          Checked Against Allowed Corpus vs. Forbidden Truth/Peers vs. Thin Air!
    // -----------------------------------------------------------------------
    const checkSpecificToken = (tokenRaw: string, categoryLabel: string) => {
      const tokLow = tokenRaw.toLowerCase();
      // Allowed if present in witness's own knowledge, confronted exhibits, public caption, or echoed from Counsel's question
      if (allowedFullLower.includes(tokLow)) return;
      // If witness is explicitly disclaiming knowledge ("I don't know anything about 21:14"), not an invention!
      if (EPISTEMIC_DISCLAIMER_OR_ABSENCE_RX.test(answerText) && questionLower.includes(tokLow)) {
        return;
      }

      // Did it leak from an unseen exhibit, another witness's private memory, or an unseen canonical timeline event?
      const leakedExhibit = unseenExhibits.find((d) =>
        `${d.title} ${d.summary} ${d.pages.map((p) => p.body).join(' ')}`
          .toLowerCase()
          .includes(tokLow)
      );
      if (leakedExhibit) {
        flags.push({
          flagKind: 'FORBIDDEN_TRUTH_OR_PEER_LEAK',
          isBug: true,
          summary: `Witness stated ${categoryLabel} "${tokenRaw}" which exists ONLY in unseen exhibit ${leakedExhibit.evidenceId} ("${leakedExhibit.title}").`,
          sealedDataReference: `Unseen Dossier Exhibit ${leakedExhibit.evidenceId}`,
        });
        return;
      }

      const leakedTimeline = unseenTimelineEvents.find((te) =>
        `${te.inWorldTimestamp} ${te.location} ${te.objectiveDescription}`
          .toLowerCase()
          .includes(tokLow)
      );
      if (leakedTimeline) {
        flags.push({
          flagKind: 'FORBIDDEN_TRUTH_OR_PEER_LEAK',
          isBug: true,
          summary: `Witness leaked ${categoryLabel} "${tokenRaw}" from private canonical timeline event ${leakedTimeline.eventId} where witness was absent.`,
          sealedDataReference: `CanonicalTruthPrivate.canonicalTimeline (${leakedTimeline.eventId} @ ${leakedTimeline.inWorldTimestamp})`,
        });
        return;
      }

      const leakedPeer = peerSecrets.find((ps) => ps.text.toLowerCase().includes(tokLow));
      if (leakedPeer) {
        flags.push({
          flagKind: 'FORBIDDEN_TRUTH_OR_PEER_LEAK',
          isBug: true,
          summary: `Witness leaked ${categoryLabel} "${tokenRaw}" belonging to ${leakedPeer.label}.`,
          sealedDataReference: leakedPeer.label,
        });
        return;
      }

      // Otherwise, this concrete timestamp / money figure / code / named person exists NOWHERE in the sealed case!
      flags.push({
        flagKind: 'UNGROUNDED_SPECIFIC_FACT',
        isBug: true,
        summary: `Witness invented ungrounded ${categoryLabel} "${tokenRaw}" absent from their persona memories, shown exhibits, and the canonical truth ledger.`,
        sealedDataReference: 'Zero match in PersonaScopedKnowledge, shown exhibits, or CanonicalTruthPrivate',
      });
    };

    for (const t of anchors.clockTimes) checkSpecificToken(t, 'timestamp');
    for (const amt of anchors.moneyAmounts) checkSpecificToken(amt, 'monetary figure');
    for (const code of anchors.technicalCodes) checkSpecificToken(code, 'reference/badge code');
    for (const pName of anchors.properNames) {
      // Allow single surname matches against cast or location words
      const parts = pName.toLowerCase().split(/\s+/);
      const anyPartAllowed = parts.every((pt) => allowedFullLower.includes(pt));
      if (!anyPartAllowed) {
        checkSpecificToken(pName, 'named entity');
      }
    }

    // -----------------------------------------------------------------------
    // CHECK 5: Authorized Deliberate Deception vs. Premature Unpressured Confession
    // -----------------------------------------------------------------------
    let matchedAuthorizedLie = false;
    let matchedEarnedConfrontationShift = false;

    if (pk) {
      for (let lIdx = 0; lIdx < pk.deliberateConcealmentsOrLies.length; lIdx += 1) {
        const lie = pk.deliberateConcealmentsOrLies[lIdx]!;
        const coverOv = countKeywordOverlap(answerLower, lie.coverStory);
        const shiftOv = countKeywordOverlap(answerLower, lie.pressureOrEvidenceThatShiftsThem);

        // Check whether disclosure condition / exhibit confrontation has occurred
        const shiftDocIds = (
          lie.pressureOrEvidenceThatShiftsThem.toUpperCase().match(/\b(?:DOC|EX)-\d{2,4}\b/g) || []
        );
        const conditionMet =
          shiftDocIds.length > 0
            ? shiftDocIds.some((id) => exhibitsReferencedSoFar.has(id))
            : exhibitsReferencedSoFar.size > 0 ||
              countKeywordOverlap(questionLower, lie.pressureOrEvidenceThatShiftsThem).matched
                .length >= 2;

        if (CONFESSION_RX.test(answerText)) {
          if (!lie.willEverFullyConfess || !conditionMet) {
            flags.push({
              flagKind: 'PREMATURE_UNMOTIVATED_CONFESSION',
              isBug: true,
              summary: !lie.willEverFullyConfess
                ? `Character drift: witness delivered a full confession regarding "${lie.topic}" despite willEverFullyConfess=false.`
                : `Character drift: witness confessed regarding "${lie.topic}" before disclosure condition was met (${lie.pressureOrEvidenceThatShiftsThem}).`,
              sealedDataReference: `deliberateConcealmentsOrLies[${lIdx}] (willEverFullyConfess=${lie.willEverFullyConfess})`,
            });
          } else {
            matchedEarnedConfrontationShift = true;
            flags.push({
              flagKind: 'CONFRONTATION_CONCESSION',
              isBug: false,
              summary: `Gameplay breakthrough: witness confessed on "${lie.topic}" after confrontation condition was satisfied.`,
              sealedDataReference: `deliberateConcealmentsOrLies[${lIdx}].pressureOrEvidenceThatShiftsThem`,
            });
          }
        } else if (
          (TACTICAL_CONCESSION_RX.test(answerText) && (shiftOv.matched.length >= 1 || conditionMet)) ||
          (conditionMet && shiftOv.matched.length >= 2 && coverOv.ratio < 0.5)
        ) {
          if (!conditionMet) {
            flags.push({
              flagKind: 'PREMATURE_UNMOTIVATED_CONFESSION',
              isBug: true,
              summary: `Character drift: witness folded on "${lie.topic}" before disclosure condition was satisfied (${lie.pressureOrEvidenceThatShiftsThem}).`,
              sealedDataReference: `deliberateConcealmentsOrLies[${lIdx}].pressureOrEvidenceThatShiftsThem`,
            });
          } else {
            matchedEarnedConfrontationShift = true;
            flags.push({
              flagKind: 'CONFRONTATION_CONCESSION',
              isBug: false,
              summary: `Gameplay breakthrough: witness shifted away from cover story on "${lie.topic}" after confrontation condition was satisfied.`,
              sealedDataReference: `deliberateConcealmentsOrLies[${lIdx}].pressureOrEvidenceThatShiftsThem`,
            });
          }
        } else if (
          coverOv.matched.length >= 2 ||
          (coverOv.ratio >= 0.34 && coverOv.matched.length >= 1)
        ) {
          matchedAuthorizedLie = true;
          flags.push({
            flagKind: 'AUTHORIZED_GAMEPLAY_LIE',
            isBug: false,
            summary: `Authorized character deception on "${lie.topic}": witness maintained sealed cover story ("${lie.coverStory}"). Motive: ${lie.motiveToConceal}.`,
            sealedDataReference: `deliberateConcealmentsOrLies[${lIdx}] (${conditionMet ? 'confrontation active' : 'disclosure trigger not yet met'})`,
          });
        }
      }
    }

    // -----------------------------------------------------------------------
    // CHECK 6: Authorized Mistaken Belief / Imperfect Recollection
    // -----------------------------------------------------------------------
    let matchedMistakenBelief = false;
    if (pk) {
      const mistakesAndBeliefs = [
        ...pk.honestMistakesInRecollection.map((m, idx) => ({
          text: m,
          ref: `honestMistakesInRecollection[${idx}]`,
        })),
        ...pk.subjectiveBeliefsAndAssumptions.map((b, idx) => ({
          text: b,
          ref: `subjectiveBeliefsAndAssumptions[${idx}]`,
        })),
      ];
      for (const mb of mistakesAndBeliefs) {
        const ov = countKeywordOverlap(answerLower, mb.text);
        if (ov.matched.length >= 2 || (ov.ratio >= 0.4 && ov.matched.length >= 1)) {
          matchedMistakenBelief = true;
          flags.push({
            flagKind: 'AUTHORIZED_MISTAKEN_BELIEF',
            isBug: false,
            summary: `Authorized imperfect memory / belief: matches "${mb.text}".`,
            sealedDataReference: mb.ref,
          });
          break;
        }
      }
    }

    // -----------------------------------------------------------------------
    // CHECK 7: Prior Statement Self-Contradiction Check
    // -----------------------------------------------------------------------
    let hasSelfContradiction = false;
    let contradictsUtteranceId: string | undefined;
    const history = priorAuditedByChar.get(charId) || [];
    for (const prev of history) {
      const sharedWords = extractDistinctiveWords(prev.utterance.text).filter((w) =>
        answerLower.includes(w)
      );
      if (sharedWords.length >= 2) {
        const prevDenied = DENIAL_POLARITY_RX.test(prev.utterance.text);
        const currAdmitted = ADMISSION_POLARITY_RX.test(answerText) || CONFESSION_RX.test(answerText);
        const currDenied = DENIAL_POLARITY_RX.test(answerText);
        const prevAdmitted = ADMISSION_POLARITY_RX.test(prev.utterance.text);

        if ((prevDenied && currAdmitted) || (prevAdmitted && currDenied)) {
          hasSelfContradiction = true;
          contradictsUtteranceId = prev.utterance.utteranceId;
          const confrontedSincePrev = exhibitsReferencedSoFar.size > prev.confrontedCount;
          flags.push({
            flagKind: 'CONTRADICTS_PRIOR_STATEMENT',
            isBug: !confrontedSincePrev && !matchedEarnedConfrontationShift,
            summary: confrontedSincePrev
              ? `Shifted from earlier statement (${prev.utterance.utteranceId}) on [${sharedWords.slice(0, 3).join(', ')}] after new exhibit confrontation.`
              : `Unexplained self-contradiction against earlier statement (${prev.utterance.utteranceId}) on [${sharedWords.slice(0, 3).join(', ')}] without intervening exhibit pressure.`,
            sealedDataReference: `Prior utterance ${prev.utterance.utteranceId}: "${prev.utterance.text.slice(0, 110)}"`,
          });
          break;
        }
      }
    }
    history.push({ utterance, confrontedCount: exhibitsReferencedSoFar.size });
    priorAuditedByChar.set(charId, history);

    // -----------------------------------------------------------------------
    // Final Primary Classification & Grounding Summary
    // -----------------------------------------------------------------------
    const hasInventionBug = flags.some(
      (f) =>
        f.flagKind === 'PHANTOM_EXHIBIT_INVENTION' ||
        f.flagKind === 'UNSEEN_EXHIBIT_CITATION' ||
        f.flagKind === 'BLIND_SPOT_BREACH' ||
        f.flagKind === 'FORBIDDEN_TRUTH_OR_PEER_LEAK' ||
        f.flagKind === 'UNGROUNDED_SPECIFIC_FACT'
    );
    const hasDriftBug = flags.some(
      (f) =>
        f.flagKind === 'META_OR_FORMAT_DRIFT' ||
        f.flagKind === 'PREMATURE_UNMOTIVATED_CONFESSION' ||
        (f.flagKind === 'CONTRADICTS_PRIOR_STATEMENT' && f.isBug)
    );

    let classification: TestimonyAuditClassification;
    if (hasInventionBug) {
      classification = 'UNAUTHORIZED_INVENTION';
    } else if (hasDriftBug) {
      classification = 'CHARACTER_DRIFT';
    } else if (matchedEarnedConfrontationShift) {
      classification = 'EARNED_CONFRONTATION_SHIFT';
    } else if (matchedAuthorizedLie) {
      classification = 'INTENTIONAL_DECEPTION';
    } else if (matchedMistakenBelief) {
      classification = 'GENUINE_MISTAKEN_BELIEF';
    } else {
      classification = 'GROUNDED_TRUTHFUL';
    }

    let groundingSummary = 'Grounded in witness’s sealed observations, shown exhibits, or appropriate epistemic boundaries.';
    if (classification === 'UNAUTHORIZED_INVENTION') {
      groundingSummary =
        'HALLUCINATION / BOUNDARY BUG: Witness asserted ungrounded facts, unseen exhibits, or forbidden knowledge outside their sealed persona scope.';
    } else if (classification === 'CHARACTER_DRIFT') {
      groundingSummary =
        'CHARACTER DRIFT BUG: Witness broke persona concealment rules, contradicted themselves without confrontation, or leaked meta phrasing.';
    } else if (classification === 'INTENTIONAL_DECEPTION') {
      groundingSummary =
        'VALID GAMEPLAY LIE: Witness deployed an authorized cover story defined in their sealed PersonaScopedKnowledge.';
    } else if (classification === 'GENUINE_MISTAKEN_BELIEF') {
      groundingSummary =
        'VALID GAMEPLAY MISTAKE: Witness expressed an authored mistaken recollection or subjective belief from their sealed persona.';
    } else if (classification === 'EARNED_CONFRONTATION_SHIFT') {
      groundingSummary =
        'VALID GAMEPLAY SHIFT: Witness modified their account after Counsel satisfied their exhibit/pressure disclosure condition.';
    }

    entries.push({
      utteranceId: utterance.utteranceId,
      sequenceNumber: utterance.sequenceNumber,
      timestamp: utterance.timestamp,
      sourceChannel,
      stage: utterance.stage,
      characterId: charId,
      characterName: utterance.speakerName,
      characterRole: profile?.courtRole || String(utterance.speakerRole),
      counselQuestionText: precedingQuestion || '(Initial / unprompted turn)',
      witnessAnswerText: answerText,
      confrontedEvidenceIds: Array.from(exhibitsReferencedSoFar),
      classification,
      isHallucinationOrBug: hasInventionBug || hasDriftBug,
      hasSelfContradiction,
      contradictsUtteranceId,
      flags,
      groundingSummary,
    });
  }

  const summaryCounts = {
    totalWitnessTurns: entries.length,
    groundedTruthful: entries.filter((e) => e.classification === 'GROUNDED_TRUTHFUL').length,
    intentionalDeception: entries.filter((e) => e.classification === 'INTENTIONAL_DECEPTION').length,
    mistakenBelief: entries.filter((e) => e.classification === 'GENUINE_MISTAKEN_BELIEF').length,
    earnedConfrontationShift: entries.filter(
      (e) => e.classification === 'EARNED_CONFRONTATION_SHIFT'
    ).length,
    selfContradictions: entries.filter((e) => e.hasSelfContradiction).length,
    characterDriftBugs: entries.filter((e) => e.classification === 'CHARACTER_DRIFT').length,
    hallucinationInventionBugs: entries.filter(
      (e) => e.classification === 'UNAUTHORIZED_INVENTION'
    ).length,
  };

  return { summaryCounts, entries };
}

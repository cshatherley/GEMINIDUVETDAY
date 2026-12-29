/**
 * THE RECORD STANDS — Case-Aware British English Speech-to-Text & Long-Speech Chunker (Part 1 Fix #3)
 *
 * Responsibilities:
 * 1. Dynamically extracts up to 128 sanitized case-specific recognition `keyterms`
 *    (cast full names & surnames, proper-noun organisations/places, exhibit IDs,
 *    monetary sums, extension numbers, 24h timestamps, and British courtroom vocabulary)
 *    for Fish `transcribe-2-pro` and `duplex.converse`.
 * 2. Splits multi-minute WAV recordings (e.g. 5-minute closing arguments) along natural
 *    low-energy vocal pauses (~45–55s windows) in pure TypeScript so single-pass ASR
 *    never drops mid-speech sentences, and also accepts pre-chunked `audioChunks` from
 *    the browser's pause-aligned Web Audio recorder.
 * 3. Enforces British English (`en-GB`) legal/general spelling and conservative
 *    case-grounded proper-noun repair (`admitted evidence` vs `omitted evidence`, etc.).
 */

import { FishAudioClient } from 'fish-audio';
import OpenAI, { toFile } from 'openai';
import type {
  CasePublic,
  SpeechChunkGapWarning,
  SpeechMishearingSuggestion,
  VoiceReasoningEngine,
} from '../../../src/shared/types.js';
import { getJudicialFormsOfAddress } from '../../../src/shared/completion-utils.js';
import { SERVER_CONFIG, getProviderKey } from '../../config.js';
import {
  assertWithinDailySpendLimit,
  recordProviderUsage,
} from '../../security/session-auth.js';

export interface AudioChunkPayload {
  audioBase64: string;
  mimeType: string;
}

export interface TranscribeCourtroomAudioInput {
  audioBase64?: string;
  mimeType?: string;
  audioChunks?: AudioChunkPayload[];
  casePublic?: CasePublic | null;
  caseId?: string;
  engine: VoiceReasoningEngine;
  recordUsage?: (entry: {
    caseId?: string;
    provider: 'fish' | 'openai';
    operation: string;
    model: string;
    durationSec?: number;
    estimatedCostUsd: number;
    latencyMs: number;
  }) => Promise<void>;
}

export interface TranscribeCourtroomAudioResult {
  text: string;
  rawOriginalText: string;
  suggestions: SpeechMishearingSuggestion[];
  chunkWarnings: SpeechChunkGapWarning[];
  chunkCount: number;
  totalDurationSec: number;
  keytermsUsedCount: number;
  provider: 'fish' | 'openai';
}

const COMMON_CAPITALIZED_STOPWORDS = new Set([
  'The',
  'This',
  'That',
  'These',
  'Those',
  'There',
  'Their',
  'They',
  'Then',
  'When',
  'Where',
  'While',
  'What',
  'Which',
  'Who',
  'Whom',
  'Whose',
  'After',
  'Before',
  'During',
  'Under',
  'Over',
  'Between',
  'Within',
  'Without',
  'Through',
  'Against',
  'About',
  'Above',
  'Below',
  'From',
  'Into',
  'Upon',
  'With',
  'For',
  'And',
  'But',
  'Not',
  'Nor',
  'Yet',
  'Once',
  'Only',
  'Also',
  'Even',
  'Each',
  'Every',
  'Some',
  'Such',
  'Both',
  'Either',
  'Neither',
  'However',
  'Therefore',
  'Moreover',
  'Furthermore',
  'Although',
  'Because',
  'Since',
  'Unless',
  'Until',
  'Looking',
  'Taken',
  'Read',
  'Note',
  'Page',
  'Date',
  'Time',
  'Item',
  'Section',
  'Part',
  'Case',
  'Court',
  'Exhibit',
  'Document',
  'Statement',
  'Witness',
  'Summary',
  'Report',
  'Extract',
  'Photograph',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]);

/**
 * Extracts prioritized, deduplicated recognition hints for a case.
 * - `transcribe-2-pro` allows up to 128 terms, each <= 50 chars, without ASCII commas.
 * - `duplex.converse` uses `{ maxTerms: 60, maxTermChars: 32 }`.
 */
export function buildCaseSttKeyterms(
  casePublic?: CasePublic | null,
  opts?: { maxTerms?: number; maxTermChars?: number }
): string[] {
  const maxTerms = opts?.maxTerms ?? 128;
  const maxTermChars = opts?.maxTermChars ?? 50;

  const judgeMember = casePublic?.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
  const addr = getJudicialFormsOfAddress(judgeMember?.fullName);

  const priorityBuckets: {
    castAndAddresses: string[];
    entitiesAndRefs: string[];
    figuresAndTimes: string[];
    courtroomTerms: string[];
  } = {
    castAndAddresses: [addr.directVocative, addr.referential, 'Your Honour'],
    entitiesAndRefs: [],
    figuresAndTimes: [],
    courtroomTerms: [
      'admitted',
      'admitted evidence',
      'admitted record',
      'unadmitted',
      'examination-in-chief',
      'cross-examination',
      're-examination',
      'compliance preview',
      'burden of proof',
      'offence',
      'defence',
      'authorised',
      'unauthorised',
      'Assize Code',
    ],
  };

  if (casePublic) {
    if (casePublic.jurisdictionName) {
      priorityBuckets.entitiesAndRefs.push(casePublic.jurisdictionName);
    }
    if (casePublic.courtDivision) {
      priorityBuckets.entitiesAndRefs.push(casePublic.courtDivision);
    }
    if (casePublic.caseTitle) {
      priorityBuckets.castAndAddresses.push(casePublic.caseTitle.replace(/,/g, ''));
    }

    // 1. Cast full names, honorific+surname, and individual name tokens
    for (const member of casePublic.cast) {
      const cleanFull = member.fullName.replace(/,/g, '').trim();
      priorityBuckets.castAndAddresses.push(cleanFull);
      const parts = cleanFull.split(/\s+/).filter(Boolean);
      const last = parts[parts.length - 1];
      if (last && last.length >= 3 && last !== 'KC' && last !== 'QC') {
        priorityBuckets.castAndAddresses.push(last);
      } else if (parts.length >= 2) {
        const surnameBeforeSilk = parts[parts.length - 2];
        if (surnameBeforeSilk && surnameBeforeSilk.length >= 3) {
          priorityBuckets.castAndAddresses.push(surnameBeforeSilk);
        }
      }
      for (const part of parts) {
        const stripped = part.replace(/^[('"]+|[)'".,;:]+$/g, '');
        if (
          stripped.length >= 4 &&
          !/^(Mr|Mrs|Ms|Miss|Dr|Prof|Sir|Dame|Lord|Lady|Justice|Judge)$/i.test(stripped)
        ) {
          priorityBuckets.castAndAddresses.push(stripped);
        }
      }
    }

    // 2. Exhibit & interview IDs
    for (const doc of casePublic.dossier) {
      priorityBuckets.entitiesAndRefs.push(doc.evidenceId);
    }
    for (const iv of casePublic.interviews || []) {
      priorityBuckets.entitiesAndRefs.push(iv.interviewId);
    }

    // 3. Scan public case corpus (strictly player-safe public fields — NEVER Truth Vault!)
    const corpusParts: string[] = [
      casePublic.caseTitle || '',
      casePublic.indictmentCharge || '',
      casePublic.locationSummary || '',
      casePublic.clientBriefing || '',
      ...(casePublic.statutoryElementsToProve || []),
    ];
    for (const doc of casePublic.dossier) {
      corpusParts.push(doc.title || '');
      corpusParts.push(doc.provenanceSummary || '');
      corpusParts.push(doc.summary || '');
      for (const page of doc.pages || []) {
        if (page.heading) corpusParts.push(page.heading);
        if (page.body) corpusParts.push(page.body);
      }
    }
    const corpus = corpusParts.join('\n');

    // 3a. Multi-word Proper Nouns (e.g. "Hallam Hydraulic", "Corvane Marine", "Rupert Selwyn", "Lantern Club", "Old Guildhall")
    const properPhraseMatches =
      corpus.match(/\b[A-Z][a-z]{2,}(?:\s+(?:of|the|&)\s+|\s+)[A-Z][a-z]{2,}(?:\s+(?:Ltd|Limited|Plc|Club|House|Hall|Act|Code|Marine|Hydraulic|Works))?\b/g) ||
      [];
    const phraseFreq = new Map<string, number>();
    for (const rawPhrase of properPhraseMatches) {
      const trimmed = rawPhrase.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      const firstWord = trimmed.split(' ')[0] || '';
      if (COMMON_CAPITALIZED_STOPWORDS.has(firstWord)) continue;
      phraseFreq.set(trimmed, (phraseFreq.get(trimmed) || 0) + 1);
    }
    const sortedPhrases = [...phraseFreq.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([p]) => p);
    const singleProperTokens: string[] = [];
    for (const phrase of sortedPhrases.slice(0, 32)) {
      priorityBuckets.entitiesAndRefs.push(phrase);
      const strippedCorp = phrase.replace(/\s+(?:Ltd|Limited|Plc)\b/i, '').trim();
      if (strippedCorp !== phrase && strippedCorp.includes(' ')) {
        priorityBuckets.entitiesAndRefs.push(strippedCorp);
      }
      // Collect distinctive leading proper token (e.g. "Hallam", "Corvane", "Selwyn") for after full phrases
      for (const tok of phrase.split(/\s+/)) {
        if (
          tok.length >= 5 &&
          /^[A-Z][a-z]+$/.test(tok) &&
          !COMMON_CAPITALIZED_STOPWORDS.has(tok) &&
          !/^(Limited|Street|Avenue|Road|Bridge|Council|Office|Officer|Director|Company|Service)$/i.test(tok)
        ) {
          singleProperTokens.push(tok);
        }
      }
    }
    priorityBuckets.entitiesAndRefs.push(...singleProperTokens);

    // 3b. Alphanumeric technical/device/submission identifiers (e.g. EWD-TAB-017, HH-3)
    const codeMatches = corpus.match(/\b[A-Z]{2,6}-[A-Z0-9]{1,6}(?:-[A-Z0-9]{1,6})?\b/g) || [];
    for (const code of codeMatches) {
      priorityBuckets.entitiesAndRefs.push(code);
    }

    // 3c. Monetary amounts (e.g. "£142.6m", "142.6 million", "£142,000" -> comma stripped -> "142000" & "142.6 million")
    const moneyMatches =
      corpus.match(/£\d+(?:\.\d+)?(?:\s*(?:m|million|thousand|bn|billion))?\b|\b\d+\.\d+\s*(?:million|billion)\b/gi) ||
      [];
    for (const m of moneyMatches) {
      const noComma = m.replace(/,/g, '').trim();
      priorityBuckets.figuresAndTimes.push(noComma);
      const decimalMillion = noComma.match(/^£?(\d+\.\d+)\s*m$/i);
      if (decimalMillion) {
        priorityBuckets.figuresAndTimes.push(`${decimalMillion[1]} million`);
        priorityBuckets.figuresAndTimes.push(`£${decimalMillion[1]} million`);
      }
    }
    // Thousands with comma in source (e.g. £142,000 -> "142 thousand pounds" / "£142000")
    const commaThousands = corpus.match(/£(\d{1,3}),000\b/g) || [];
    for (const ct of commaThousands) {
      const num = ct.replace(/[£,]/g, '');
      const lead = ct.match(/£(\d{1,3}),000/)?.[1];
      if (lead) priorityBuckets.figuresAndTimes.push(`${lead} thousand`);
      priorityBuckets.figuresAndTimes.push(`£${num}`);
    }

    // 3d. Telephone extensions & room numbers (e.g. "extension 211")
    const extMatches = corpus.match(/\b(?:extension|ext\.?|room)\s+\d{2,5}\b/gi) || [];
    for (const ext of extMatches) {
      const normExt = ext.replace(/^ext\.?\s+/i, 'extension ').replace(/\s+/g, ' ').trim();
      priorityBuckets.figuresAndTimes.unshift(normExt);
    }

    // 3e. Key 24-hour clock timestamps (e.g. "21:14", "22:14", "22:27", "22:31", "08:12")
    const timeMatches = corpus.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/g) || [];
    const timeFreq = new Map<string, number>();
    for (const tm of timeMatches) {
      timeFreq.set(tm, (timeFreq.get(tm) || 0) + 1);
    }
    for (const [tm] of [...timeFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
      priorityBuckets.figuresAndTimes.push(tm);
    }
  }

  // Deduplicate each bucket first so every bucket gets guaranteed representation inside maxTerms!
  const dedupeBucket = (items: string[], cap: number): string[] => {
    const out: string[] = [];
    const s = new Set<string>();
    for (const raw of items) {
      // eslint-disable-next-line no-control-regex
      const sanitized = raw.replace(/[\x00-\x1f\x7f<,]/g, ' ').replace(/\s+/g, ' ').trim();
      if (sanitized.length < 2 || [...sanitized].length > maxTermChars) continue;
      const k = sanitized.toLowerCase();
      if (s.has(k)) continue;
      s.add(k);
      out.push(sanitized);
      if (out.length >= cap) break;
    }
    return out;
  };

  const combined = [
    ...dedupeBucket(priorityBuckets.castAndAddresses, 30),
    ...dedupeBucket(priorityBuckets.courtroomTerms, 16),
    ...dedupeBucket(priorityBuckets.figuresAndTimes, 26),
    ...dedupeBucket(priorityBuckets.entitiesAndRefs, 64),
  ];

  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of combined) {
    // Strip ASCII commas (forbidden by Fish transcribe-2-pro keyterms), `<`, and control chars
    // eslint-disable-next-line no-control-regex
    const sanitized = raw.replace(/[\x00-\x1f\x7f<,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (sanitized.length < 2 || [...sanitized].length > maxTermChars) continue;
    const key = sanitized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(sanitized);
    if (clean.length >= maxTerms) break;
  }
  return clean;
}

/**
 * Encodes 16-bit signed mono PCM samples into a standalone RIFF WAV Buffer.
 */
export function encodeMonoPcm16ToWav(samples: Int16Array, sampleRate: number): Buffer {
  const dataByteLen = samples.length * 2;
  const out = Buffer.allocUnsafe(44 + dataByteLen);
  out.write('RIFF', 0, 'ascii');
  out.writeUInt32LE(36 + dataByteLen, 4);
  out.write('WAVE', 8, 'ascii');
  out.write('fmt ', 12, 'ascii');
  out.writeUInt32LE(16, 16); // PCM fmt chunk size
  out.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  out.writeUInt16LE(1, 22); // NumChannels = 1 (mono)
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  out.writeUInt16LE(2, 32); // BlockAlign
  out.writeUInt16LE(16, 34); // BitsPerSample
  out.write('data', 36, 'ascii');
  out.writeUInt32LE(dataByteLen, 40);
  for (let i = 0; i < samples.length; i++) {
    out.writeInt16LE(samples[i]!, 44 + i * 2);
  }
  return out;
}

/**
 * Parses a standard RIFF WAVE buffer (PCM 16-bit, PCM 8-bit, or IEEE float 32-bit; mono or multi-channel)
 * into mono 16-bit PCM samples + sampleRate, and splits recordings longer than `maxSingleChunkSec`
 * at the quietest natural breath/silence valleys every ~45–55 seconds so zero words are truncated
 * and multi-minute speeches never suffer mid-speech sentence drops.
 */
export function splitWavBufferAtSilenceValleys(
  wavBuf: Buffer,
  opts?: {
    minWindowSec?: number;
    targetWindowSec?: number;
    maxWindowSec?: number;
    maxSingleChunkSec?: number;
  }
): Array<{ wavBuffer: Buffer; durationSec: number }> | null {
  if (
    wavBuf.length < 44 ||
    wavBuf.toString('ascii', 0, 4) !== 'RIFF' ||
    wavBuf.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    return null;
  }

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataByteLen = 0;

  let offset = 12;
  while (offset + 8 <= wavBuf.length) {
    const chunkId = wavBuf.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= wavBuf.length) {
      audioFormat = wavBuf.readUInt16LE(bodyStart);
      numChannels = wavBuf.readUInt16LE(bodyStart + 2);
      sampleRate = wavBuf.readUInt32LE(bodyStart + 4);
      bitsPerSample = wavBuf.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataByteLen = Math.min(chunkSize, wavBuf.length - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (
    dataOffset < 0 ||
    dataByteLen <= 0 ||
    numChannels < 1 ||
    sampleRate < 8000 ||
    !((audioFormat === 1 && (bitsPerSample === 16 || bitsPerSample === 8)) ||
      (audioFormat === 3 && bitsPerSample === 32))
  ) {
    return null;
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameStride = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataByteLen / frameStride);
  if (totalFrames <= 0) return null;

  const totalDurationSec = totalFrames / sampleRate;
  const maxSingleChunkSec = opts?.maxSingleChunkSec ?? 60;
  if (totalDurationSec <= maxSingleChunkSec) {
    return [{ wavBuffer: wavBuf, durationSec: totalDurationSec }];
  }

  // Downmix to mono Int16Array for clean RMS valley finding and compact upload chunks
  const mono = new Int16Array(totalFrames);
  for (let f = 0; f < totalFrames; f++) {
    let acc = 0;
    const base = dataOffset + f * frameStride;
    for (let ch = 0; ch < numChannels; ch++) {
      const p = base + ch * bytesPerSample;
      if (audioFormat === 1 && bitsPerSample === 16) {
        acc += wavBuf.readInt16LE(p);
      } else if (audioFormat === 1 && bitsPerSample === 8) {
        acc += (wavBuf.readUInt8(p) - 128) * 256;
      } else {
        const flt = wavBuf.readFloatLE(p);
        const clamped = Math.max(-1, Math.min(1, Number.isFinite(flt) ? flt : 0));
        acc += Math.round(clamped * 32767);
      }
    }
    mono[f] = Math.max(-32768, Math.min(32767, Math.round(acc / numChannels)));
  }

  const minWindowSec = opts?.minWindowSec ?? 36;
  const targetWindowSec = opts?.targetWindowSec ?? 48;
  const maxWindowSec = opts?.maxWindowSec ?? 58;

  // Compute RMS energy in 50ms hop windows so we always split right inside a natural breath pause
  const hopSamples = Math.max(1, Math.floor(sampleRate * 0.05)); // 50 ms
  const totalHops = Math.ceil(totalFrames / hopSamples);
  const hopRms = new Float32Array(totalHops);
  for (let h = 0; h < totalHops; h++) {
    const start = h * hopSamples;
    const end = Math.min(totalFrames, start + hopSamples);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const v = mono[i]!;
      sumSq += v * v;
    }
    hopRms[h] = Math.sqrt(sumSq / Math.max(1, end - start));
  }

  const chunks: Array<{ wavBuffer: Buffer; durationSec: number }> = [];
  let cursorFrame = 0;

  while (cursorFrame < totalFrames) {
    const remainingSec = (totalFrames - cursorFrame) / sampleRate;
    if (remainingSec <= maxSingleChunkSec) {
      const slice = mono.subarray(cursorFrame, totalFrames);
      chunks.push({
        wavBuffer: encodeMonoPcm16ToWav(slice, sampleRate),
        durationSec: slice.length / sampleRate,
      });
      break;
    }

    const minHop = Math.max(0, Math.floor((cursorFrame + minWindowSec * sampleRate) / hopSamples));
    const targetHop = Math.min(
      totalHops - 1,
      Math.floor((cursorFrame + targetWindowSec * sampleRate) / hopSamples)
    );
    const maxHop = Math.min(
      totalHops - 1,
      Math.floor((cursorFrame + maxWindowSec * sampleRate) / hopSamples)
    );

    // Find a 250ms (5-hop) low-energy valley closest to targetWindowSec (with strong preference for true silence)
    let bestCenterHop = targetHop;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let h = minHop + 2; h <= maxHop - 2; h++) {
      let localAvgRms = 0;
      for (let k = -2; k <= 2; k++) {
        localAvgRms += hopRms[h + k] || 0;
      }
      localAvgRms /= 5;
      const distancePenalty = Math.abs(h - targetHop) * 1.5;
      const score = localAvgRms + distancePenalty;
      if (score < bestScore) {
        bestScore = score;
        bestCenterHop = h;
      }
    }

    const splitFrame = Math.min(
      totalFrames,
      Math.max(cursorFrame + Math.floor(minWindowSec * sampleRate), bestCenterHop * hopSamples)
    );
    const slice = mono.subarray(cursorFrame, splitFrame);
    chunks.push({
      wavBuffer: encodeMonoPcm16ToWav(slice, sampleRate),
      durationSec: slice.length / sampleRate,
    });
    cursorFrame = splitFrame;
  }

  return chunks;
}

const US_TO_UK_SPELLING_RULES: Array<[RegExp, string]> = [
  [/\boffenses\b/gi, 'offences'],
  [/\boffense\b/gi, 'offence'],
  [/\bdefenses\b/gi, 'defences'],
  [/\bdefense\b/gi, 'defence'],
  [/\bcounselors\b/gi, 'counsellors'],
  [/\bcounselor\b/gi, 'counsellor'],
  [/\bunauthorized\b/gi, 'unauthorised'],
  [/\bauthorizations\b/gi, 'authorisations'],
  [/\bauthorization\b/gi, 'authorisation'],
  [/\bauthorizing\b/gi, 'authorising'],
  [/\bauthorized\b/gi, 'authorised'],
  [/\bauthorizes\b/gi, 'authorises'],
  [/\bauthorize\b/gi, 'authorise'],
  [/\bcharacterizing\b/gi, 'characterising'],
  [/\bcharacterized\b/gi, 'characterised'],
  [/\bcharacterize\b/gi, 'characterise'],
  [/\brecognizing\b/gi, 'recognising'],
  [/\brecognized\b/gi, 'recognised'],
  [/\brecognize\b/gi, 'recognise'],
  [/\bapologizing\b/gi, 'apologising'],
  [/\bapologized\b/gi, 'apologised'],
  [/\bapologize\b/gi, 'apologise'],
  [/\bsummarizing\b/gi, 'summarising'],
  [/\bsummarized\b/gi, 'summarised'],
  [/\bsummarize\b/gi, 'summarise'],
  [/\bemphasizing\b/gi, 'emphasising'],
  [/\bemphasized\b/gi, 'emphasised'],
  [/\bemphasize\b/gi, 'emphasise'],
  [/\banalyzing\b/gi, 'analysing'],
  [/\banalyzed\b/gi, 'analysed'],
  [/\banalyze\b/gi, 'analyse'],
  [/\borganizations\b/gi, 'organisations'],
  [/\borganization\b/gi, 'organisation'],
  [/\bbehaviors\b/gi, 'behaviours'],
  [/\bbehavior\b/gi, 'behaviour'],
  [/\bfavorable\b/gi, 'favourable'],
  [/\bunfavorable\b/gi, 'unfavourable'],
  [/\bfavored\b/gi, 'favoured'],
  [/\bfavor\b/gi, 'favour'],
  [/\bhonorable\b/gi, 'honourable'],
  [/\bhonored\b/gi, 'honoured'],
  [/\byour honor\b/gi, 'Your Honour'],
  [/\bneighboring\b/gi, 'neighbouring'],
  [/\bneighbors\b/gi, 'neighbours'],
  [/\bneighbor\b/gi, 'neighbour'],
  [/\bskeptical\b/gi, 'sceptical'],
  [/\bcenters\b/gi, 'centres'],
  [/\bcenter\b/gi, 'centre'],
];

function preserveInitialCase(sourceMatch: string, replacement: string): string {
  if (sourceMatch === sourceMatch.toUpperCase() && sourceMatch.length > 1) {
    return replacement.toUpperCase();
  }
  if (sourceMatch[0] && sourceMatch[0] === sourceMatch[0].toUpperCase()) {
    return replacement[0]!.toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

/**
 * Review Point 4: Normalizes ASR transcripts strictly to British English (`en-GB`) orthography
 * (`offense -> offence`, `defense -> defence`, `authorized -> authorised`, `Your Honor -> Your Honour`).
 * NEVER swaps `omitted`/`admitted` and NEVER rewrites people's names automatically!
 */
export function normalizeBritishCourtroomTranscript(
  rawText: string,
  _casePublic?: CasePublic | null
): string {
  if (!rawText) return '';
  let text = rawText
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\b(Mr|Mrs|Ms|Dr)\.\s+/g, '$1 ')
    .trim();

  for (const [pattern, target] of US_TO_UK_SPELLING_RULES) {
    text = text.replace(pattern, (matched) => preserveInitialCase(matched, target));
  }

  return text;
}

/**
 * Review Point 4: Detects potential ASR mishearings in a recorded speech WITHOUT mutating
 * the transcript, so the player can review each highlighted candidate and choose Accept or Ignore.
 */
export function detectPotentialSpeechMishearings(
  transcript: string,
  casePublic?: CasePublic | null
): SpeechMishearingSuggestion[] {
  if (!transcript.trim()) return [];
  const suggestions: SpeechMishearingSuggestion[] = [];
  const seenKeys = new Set<string>();

  const pushSuggestion = (
    heardText: string,
    suggestedText: string,
    reason: string,
    matchIndex: number
  ) => {
    if (heardText === suggestedText) return;
    const key = `${matchIndex}::${heardText.toLowerCase()}::${suggestedText.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const contextBefore = transcript.slice(Math.max(0, matchIndex - 24), matchIndex);
    const contextAfter = transcript.slice(
      matchIndex + heardText.length,
      Math.min(transcript.length, matchIndex + heardText.length + 24)
    );
    suggestions.push({
      suggestionId: `sug_${suggestions.length + 1}_${matchIndex}`,
      heardText,
      suggestedText,
      reason,
      matchIndex,
      contextBefore,
      contextAfter,
    });
  };

  // 1. Optional homophone suggestion for "on/upon the omitted evidence/record" (never auto-replaced!)
  const homophoneRe =
    /\b(?:on|upon|from|in|within)\s+the\s+(omitted\s+(?:evidence|record|exhibits?))\b/gi;
  let hm: RegExpExecArray | null;
  while ((hm = homophoneRe.exec(transcript)) !== null) {
    const phrase = hm[1]!;
    const idx = hm.index + hm[0].indexOf(phrase);
    const replacement = phrase.replace(/^omitted/i, (m) =>
      preserveInitialCase(m, 'admitted')
    );
    pushSuggestion(
      phrase,
      replacement,
      'Possible courtroom homophone — keep "omitted" if referring to undisclosed material, or replace with "admitted".',
      idx
    );
  }

  if (!casePublic) return suggestions;

  // 2. Near-miss cast surnames & proper names (surfaced as optional player suggestions only)
  const canonicalSurnames: string[] = [];
  for (const member of casePublic.cast) {
    const parts = member.fullName
      .replace(/,/g, '')
      .trim()
      .split(/\s+/)
      .filter((p) => p !== 'KC' && p !== 'QC');
    const surname = parts[parts.length - 1];
    if (surname && surname.length >= 4 && /^[A-Z][a-zA-Z'-]+$/.test(surname)) {
      canonicalSurnames.push(surname);
    }
  }
  const surnameLowerSet = new Set(canonicalSurnames.map((s) => s.toLowerCase()));

  const titledRe = /\b(Mr|Mrs|Ms|Miss|Dr|Justice)\.?\s+([A-Z][a-z]{3,})\b/g;
  let tm: RegExpExecArray | null;
  while ((tm = titledRe.exec(transcript)) !== null) {
    const title = tm[1]!;
    const token = tm[2]!;
    if (surnameLowerSet.has(token.toLowerCase())) continue;
    const tl = token.toLowerCase();
    let bestSurname: string | null = null;
    let bestDist = 99;
    for (const cand of canonicalSurnames) {
      const cl = cand.toLowerCase();
      if (cl[0] !== tl[0]) continue;
      const dist = levenshteinDistance(tl, cl);
      const maxAllowed = cand.length >= 8 ? 3 : cand.length >= 5 ? 2 : 1;
      if (dist > 0 && dist <= maxAllowed && dist < bestDist) {
        bestDist = dist;
        bestSurname = cand;
      }
    }
    if (bestSurname) {
      pushSuggestion(
        tm[0],
        `${title} ${bestSurname}`,
        `Close match to case participant "${bestSurname}".`,
        tm.index
      );
    }
  }

  // Bare long surname near-misses (e.g. "Marchbrook" -> "Marchbank", "Colbrook" -> "Colebrook")
  const bareWordRe = /\b([A-Z][a-z]{5,})\b/g;
  let bm: RegExpExecArray | null;
  while ((bm = bareWordRe.exec(transcript)) !== null) {
    const word = bm[1]!;
    const wl = word.toLowerCase();
    if (surnameLowerSet.has(wl)) continue;
    for (const cand of canonicalSurnames) {
      if (cand.length < 7) continue;
      const cl = cand.toLowerCase();
      if (wl.slice(0, 3) !== cl.slice(0, 3)) continue;
      const dist = levenshteinDistance(wl, cl);
      if (dist > 0 && dist <= 2) {
        pushSuggestion(
          word,
          cand,
          `Close match to case participant "${cand}".`,
          bm.index
        );
        break;
      }
    }
  }

  return suggestions;
}

function doesAudioChunkContainAudibleSpeech(buf: Buffer, mimeType: string): boolean {
  if (!buf || buf.length < 256) return false;
  const isRiffWav =
    mimeType.includes('wav') ||
    (buf.length >= 44 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WAVE');
  if (!isRiffWav) {
    return buf.length >= 1500;
  }

  let bitsPerSample = 16;
  let audioFormat = 1;
  let sampleRate = 16000;
  let numChannels = 1;
  let dataOffset = 44;
  let dataByteLen = Math.max(0, buf.length - 44);

  let offset = 12;
  while (offset + 8 <= buf.length) {
    const cid = buf.toString('ascii', offset, offset + 4);
    const csize = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (cid === 'fmt ' && csize >= 16 && body + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(body);
      numChannels = Math.max(1, buf.readUInt16LE(body + 2));
      sampleRate = Math.max(8000, buf.readUInt32LE(body + 4));
      bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (cid === 'data') {
      dataOffset = body;
      dataByteLen = Math.min(csize, buf.length - body);
      break;
    }
    offset = body + csize + (csize % 2);
  }

  const bytesPerSample = Math.max(1, bitsPerSample / 8);
  const frameStride = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataByteLen / frameStride);
  if (totalFrames < sampleRate * 0.4) return false;

  let sumSq = 0;
  let peak = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(totalFrames / 4000));
  for (let f = 0; f < totalFrames; f += step) {
    const p = dataOffset + f * frameStride;
    if (p + bytesPerSample > buf.length) break;
    let s = 0;
    if (audioFormat === 1 && bitsPerSample === 16) {
      s = Math.abs(buf.readInt16LE(p));
    } else if (audioFormat === 1 && bitsPerSample === 8) {
      s = Math.abs(buf.readUInt8(p) - 128) * 256;
    } else if (audioFormat === 3 && bitsPerSample === 32) {
      s = Math.round(Math.min(1, Math.abs(buf.readFloatLE(p) || 0)) * 32767);
    }
    if (s > peak) peak = s;
    sumSq += s * s;
    count += 1;
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  return rms >= 180 || peak >= 900;
}

function formatClockMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

interface SingleChunkTranscriptionOutcome {
  text: string;
  durationSec: number;
  hadAudibleSpeech: boolean;
  failureReason?: 'EMPTY_AFTER_RETRY' | 'PROVIDER_ERROR';
  errorDetail?: string;
}

async function transcribeSingleChunkWithFish(params: {
  fishClient: FishAudioClient;
  buf: Buffer;
  mimeType: string;
  chunkIndex: number;
  keyterms: string[];
}): Promise<SingleChunkTranscriptionOutcome> {
  const ext = params.mimeType.includes('mp4')
    ? 'm4a'
    : params.mimeType.includes('wav')
      ? 'wav'
      : params.mimeType.includes('mpeg') || params.mimeType.includes('mp3')
        ? 'mp3'
        : 'webm';
  const hadAudibleSpeech = doesAudioChunkContainAudibleSpeech(params.buf, params.mimeType);

  let lastErr: unknown;
  let lastDuration = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await params.fishClient.speechToText.convert({
        audio: new File([new Uint8Array(params.buf)], `speech_chunk_${params.chunkIndex}.${ext}`, {
          type: params.mimeType,
        }),
        model: SERVER_CONFIG.models.fishTranscribeModel,
        language: 'en',
        diarize: false,
        tag_audio_events: false,
        text_format: 'written',
        keyterms: params.keyterms.length > 0 ? params.keyterms : undefined,
      });
      const text = (res.text || '').trim();
      lastDuration = Number.isFinite(res.duration) ? res.duration : 0;
      if (text || !hadAudibleSpeech) {
        return {
          text,
          durationSec: lastDuration,
          hadAudibleSpeech,
        };
      }
      // Audible speech chunk returned empty string — retry before flagging gap!
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 120));
      }
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 180));
      }
    }
  }

  return {
    text: '',
    durationSec: lastDuration,
    hadAudibleSpeech,
    failureReason: lastErr ? 'PROVIDER_ERROR' : 'EMPTY_AFTER_RETRY',
    errorDetail: lastErr instanceof Error ? lastErr.message : undefined,
  };
}

async function transcribeSingleChunkWithOpenAi(params: {
  openAiClient: OpenAI;
  buf: Buffer;
  mimeType: string;
  chunkIndex: number;
  keyterms: string[];
}): Promise<SingleChunkTranscriptionOutcome> {
  const ext = params.mimeType.includes('mp4')
    ? 'm4a'
    : params.mimeType.includes('wav')
      ? 'wav'
      : params.mimeType.includes('mpeg') || params.mimeType.includes('mp3')
        ? 'mp3'
        : 'webm';
  const hadAudibleSpeech = doesAudioChunkContainAudibleSpeech(params.buf, params.mimeType);

  const promptHint = [
    'Transcribe verbatim in British English legal spelling (offence, defence, authorised).',
    params.keyterms.length > 0
      ? `Expected proper names, exhibits, and figures: ${params.keyterms.slice(0, 64).join(', ')}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const file = await toFile(params.buf, `speech_chunk_${params.chunkIndex}.${ext}`, {
        type: params.mimeType,
      });
      const tr = await params.openAiClient.audio.transcriptions.create({
        model: SERVER_CONFIG.models.transcribeModel,
        file,
        language: 'en',
        prompt: promptHint,
      });
      const text = (tr.text || '').trim();
      if (text || !hadAudibleSpeech) {
        return {
          text,
          durationSec: 0,
          hadAudibleSpeech,
        };
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 120));
      }
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 180));
      }
    }
  }

  return {
    text: '',
    durationSec: 0,
    hadAudibleSpeech,
    failureReason: lastErr ? 'PROVIDER_ERROR' : 'EMPTY_AFTER_RETRY',
    errorDetail: lastErr instanceof Error ? lastErr.message : undefined,
  };
}

function assembleMultiChunkTranscriptWithGapWarnings(
  outcomes: Array<{
    outcome: SingleChunkTranscriptionOutcome;
    estDurationSec: number;
  }>
): {
  rawJoinedText: string;
  chunkWarnings: SpeechChunkGapWarning[];
  totalDurationSec: number;
} {
  const totalChunks = outcomes.length;
  const parts: string[] = [];
  const chunkWarnings: SpeechChunkGapWarning[] = [];
  let cursorSec = 0;

  // If EVERY chunk failed with PROVIDER_ERROR, surface the provider outage cleanly
  const allProviderFailed =
    totalChunks > 0 && outcomes.every((o) => o.outcome.failureReason === 'PROVIDER_ERROR');
  if (allProviderFailed) {
    throw new Error(
      outcomes[0]?.outcome.errorDetail || 'Speech transcription service failed across all audio segments.'
    );
  }

  for (let i = 0; i < totalChunks; i++) {
    const { outcome, estDurationSec } = outcomes[i]!;
    const segDur = outcome.durationSec || estDurationSec || 15;
    const startSec = cursorSec;
    const endSec = cursorSec + segDur;
    cursorSec = endSec;

    if (outcome.text) {
      parts.push(outcome.text);
    } else if (outcome.hadAudibleSpeech || outcome.failureReason === 'PROVIDER_ERROR') {
      const rangeStr = `${formatClockMmSs(startSec)}–${formatClockMmSs(endSec)}`;
      const marker = `[INAUDIBLE / TRANSCRIPTION GAP ~${rangeStr}]`;
      parts.push(marker);
      chunkWarnings.push({
        chunkIndex: i,
        totalChunks,
        approxStartSec: Math.round(startSec),
        approxEndSec: Math.round(endSec),
        reason: outcome.failureReason || 'EMPTY_AFTER_RETRY',
        message: `Segment ${i + 1} of ${totalChunks} (~${rangeStr}) returned no words after retrying. Check ${marker} in your draft before submitting.`,
      });
    }
  }

  return {
    rawJoinedText: parts.join(' ').trim(),
    chunkWarnings,
    totalDurationSec: cursorSec,
  };
}

/**
 * Transcribes spoken courtroom monologues (including 5+ minute speeches) with
 * case-specific vocabulary hints, automatic silence-valley WAV chunking, British English
 * spelling normalization, non-destructive mishearing suggestions, and explicit gap warnings.
 */
export async function transcribeCourtroomAudio(
  input: TranscribeCourtroomAudioInput
): Promise<TranscribeCourtroomAudioResult> {
  const fishKey = getProviderKey('FISH_API_KEY');
  const openAiKey = getProviderKey('OPENAI_API_KEY');
  const useFish = Boolean(fishKey && (input.engine === 'FISH_CLAUDE' || !openAiKey));

  if (!useFish && !openAiKey) {
    const err = new Error(
      'Speech transcription credentials unavailable; use browser speech preview or text fallback.'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = 'TRANSCRIBE_UNAVAILABLE';
    throw err;
  }

  await assertWithinDailySpendLimit();

  const keyterms = buildCaseSttKeyterms(input.casePublic, {
    maxTerms: 128,
    maxTermChars: 50,
  });

  // Prepare ordered list of audio buffers to transcribe without dropping any segment
  const preparedChunks: Array<{ buf: Buffer; mimeType: string; estDurationSec: number }> = [];

  if (input.audioChunks && input.audioChunks.length > 0) {
    for (const ch of input.audioChunks) {
      if (!ch.audioBase64 || ch.audioBase64.length < 16) continue;
      const rawBuf = Buffer.from(ch.audioBase64, 'base64');
      const mime = ch.mimeType || 'audio/wav';
      const splitWav = mime.includes('wav') ? splitWavBufferAtSilenceValleys(rawBuf) : null;
      if (splitWav && splitWav.length > 1) {
        for (const sw of splitWav) {
          preparedChunks.push({
            buf: sw.wavBuffer,
            mimeType: 'audio/wav',
            estDurationSec: sw.durationSec,
          });
        }
      } else {
        preparedChunks.push({
          buf: rawBuf,
          mimeType: mime,
          estDurationSec: splitWav?.[0]?.durationSec ?? 0,
        });
      }
    }
  } else if (input.audioBase64 && input.audioBase64.length >= 16) {
    const rawBuf = Buffer.from(input.audioBase64, 'base64');
    const mime = input.mimeType || 'audio/webm';
    const splitWav =
      mime.includes('wav') ||
      (rawBuf.length >= 44 &&
        rawBuf.toString('ascii', 0, 4) === 'RIFF' &&
        rawBuf.toString('ascii', 8, 12) === 'WAVE')
        ? splitWavBufferAtSilenceValleys(rawBuf)
        : null;
    if (splitWav && splitWav.length > 0) {
      for (const sw of splitWav) {
        preparedChunks.push({
          buf: sw.wavBuffer,
          mimeType: 'audio/wav',
          estDurationSec: sw.durationSec,
        });
      }
    } else {
      preparedChunks.push({
        buf: rawBuf,
        mimeType: mime,
        estDurationSec: 0,
      });
    }
  } else {
    throw new Error('No valid audio payload provided for transcription.');
  }

  const startMs = Date.now();
  const usageRecorder = input.recordUsage ?? recordProviderUsage;

  if (useFish && fishKey) {
    const fishClient = new FishAudioClient({ apiKey: fishKey });
    const chunkOutcomes = new Array<{
      outcome: SingleChunkTranscriptionOutcome;
      estDurationSec: number;
    }>(preparedChunks.length);

    let nextIdx = 0;
    const workerCount = Math.min(2, preparedChunks.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (nextIdx < preparedChunks.length) {
          const idx = nextIdx++;
          const item = preparedChunks[idx]!;
          const out = await transcribeSingleChunkWithFish({
            fishClient,
            buf: item.buf,
            mimeType: item.mimeType,
            chunkIndex: idx,
            keyterms,
          });
          chunkOutcomes[idx] = {
            outcome: out,
            estDurationSec: item.estDurationSec,
          };
        }
      })
    );

    const assembled = assembleMultiChunkTranscriptWithGapWarnings(chunkOutcomes);
    const normalized = normalizeBritishCourtroomTranscript(
      assembled.rawJoinedText,
      input.casePublic
    );
    const suggestions = detectPotentialSpeechMishearings(normalized, input.casePublic);

    await usageRecorder({
      caseId: input.caseId,
      provider: 'fish',
      operation: 'closing_speech_transcribe',
      model: SERVER_CONFIG.models.fishTranscribeModel,
      durationSec: Math.round(assembled.totalDurationSec),
      estimatedCostUsd: Number((((assembled.totalDurationSec || 10) / 3600) * 0.06).toFixed(6)),
      latencyMs: Date.now() - startMs,
    });

    return {
      text: normalized,
      rawOriginalText: assembled.rawJoinedText,
      suggestions,
      chunkWarnings: assembled.chunkWarnings,
      chunkCount: preparedChunks.length,
      totalDurationSec: assembled.totalDurationSec,
      keytermsUsedCount: keyterms.length,
      provider: 'fish',
    };
  }

  const openAiClient = new OpenAI({ apiKey: openAiKey!, timeout: 90_000 });
  const chunkOutcomes: Array<{
    outcome: SingleChunkTranscriptionOutcome;
    estDurationSec: number;
  }> = [];
  for (let i = 0; i < preparedChunks.length; i++) {
    const item = preparedChunks[i]!;
    const out = await transcribeSingleChunkWithOpenAi({
      openAiClient,
      buf: item.buf,
      mimeType: item.mimeType,
      chunkIndex: i,
      keyterms,
    });
    chunkOutcomes.push({
      outcome: out,
      estDurationSec: item.estDurationSec || 30,
    });
  }

  const assembled = assembleMultiChunkTranscriptWithGapWarnings(chunkOutcomes);
  const normalized = normalizeBritishCourtroomTranscript(assembled.rawJoinedText, input.casePublic);
  const suggestions = detectPotentialSpeechMishearings(normalized, input.casePublic);

  await usageRecorder({
    caseId: input.caseId,
    provider: 'openai',
    operation: 'closing_speech_transcribe',
    model: SERVER_CONFIG.models.transcribeModel,
    durationSec: Math.round(assembled.totalDurationSec),
    estimatedCostUsd: Number(((Math.max(30, assembled.totalDurationSec) / 60) * 0.006).toFixed(6)),
    latencyMs: Date.now() - startMs,
  });

  return {
    text: normalized,
    rawOriginalText: assembled.rawJoinedText,
    suggestions,
    chunkWarnings: assembled.chunkWarnings,
    chunkCount: preparedChunks.length,
    totalDurationSec: assembled.totalDurationSec,
    keytermsUsedCount: keyterms.length,
    provider: 'openai',
  };
}

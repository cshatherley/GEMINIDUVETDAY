/**
 * THE RECORD STANDS — Completion Integrity, Stage-Direction Sanitization & Bench Honorifics
 *
 * Pure, provider-agnostic utilities enforcing:
 * - Item #1 & #40 (Completion Integrity): Structural prose completion checks, non-duplicating
 *   continuation stitching (including mid-word cut-offs like "made without law" + "ful authority"),
 *   zero-loss multi-segment speech splitting, and MPEG Layer III frame inspection/concatenation.
 * - Item #10: Exact British High Court of Assize judicial forms of address ("My Lord" / "Your Lordship"
 *   vs "My Lady" / "Your Ladyship") and bench-trial jury-reference scrubbing.
 * - Item #12: Removal of "*stage directions*" across all newly generated answers and speeches.
 */

export interface JudicialFormsOfAddress {
  directHonorific: 'My Lord' | 'My Lady';
  thirdPersonHonorific: 'Your Lordship' | 'Your Ladyship';
  possessiveHonorific: "Your Lordship's" | "Your Ladyship's";
  directVocative: 'My Lord' | 'My Lady';
  referential: 'Your Lordship' | 'Your Ladyship';
  isMaleJudge: boolean;
}

export function getJudicialFormsOfAddress(presidingJudgeName?: string | null): JudicialFormsOfAddress {
  const name = (presidingJudgeName || '').trim();
  if (/^(?:mrs|ms|miss|dame|lady)\b/i.test(name) || /\b(?:mrs|ms|dame|lady)\s+justice\b/i.test(name)) {
    return {
      directHonorific: 'My Lady',
      thirdPersonHonorific: 'Your Ladyship',
      possessiveHonorific: "Your Ladyship's",
      directVocative: 'My Lady',
      referential: 'Your Ladyship',
      isMaleJudge: false,
    };
  }
  // Default for "Mr Justice ..." or unspecified Assize Justice
  return {
    directHonorific: 'My Lord',
    thirdPersonHonorific: 'Your Lordship',
    possessiveHonorific: "Your Lordship's",
    directVocative: 'My Lord',
    referential: 'Your Lordship',
    isMaleJudge: true,
  };
}

/**
 * Scrubs any accidental jury greeting (Assize trials are bench trials before a single Judge)
 * and aligns judicial honorifics ("My Lord" vs "My Lady") on newly generated advocacy/tenders.
 */
export function sanitizeBenchFormsOfAddress(
  rawText: string,
  presidingJudgeName?: string | null
): string {
  const forms = getJudicialFormsOfAddress(presidingJudgeName);
  let out = rawText;

  // 1. Remove jury greetings ("May it please the Court, members of the jury." -> "May it please the Court.")
  out = out
    .replace(/,\s*(?:and\s+)?(?:ladies\s+and\s+gentlemen\s+of\s+the\s+jury|members\s+of\s+the\s+jury)/gi, '')
    .replace(/\b(?:ladies\s+and\s+gentlemen\s+of\s+the\s+jury|members\s+of\s+the\s+jury)\s*,?\s*/gi, '')
    .replace(/\bthe\s+jury\s+must\b/gi, 'the Court must')
    .replace(/\bask\s+the\s+jury\b/gi, 'ask the Court')
    .replace(/\binvite\s+the\s+jury\b/gi, 'invite the Court');

  // 2. Align judicial gender honorifics
  if (forms.isMaleJudge) {
    out = out
      .replace(/\bMy\s+Lady\b/gi, 'My Lord')
      .replace(/\bYour\s+Ladyship's\b/gi, "Your Lordship's")
      .replace(/\bYour\s+Ladyship\b/gi, 'Your Lordship')
      .replace(/\bHer\s+Ladyship's\b/gi, "His Lordship's")
      .replace(/\bHer\s+Ladyship\b/gi, 'His Lordship');
  } else {
    out = out
      .replace(/\bMy\s+Lord\b/gi, 'My Lady')
      .replace(/\bYour\s+Lordship's\b/gi, "Your Ladyship's")
      .replace(/\bYour\s+Lordship\b/gi, 'Your Ladyship')
      .replace(/\bHis\s+Lordship's\b/gi, "Her Ladyship's")
      .replace(/\bHis\s+Lordship\b/gi, 'Her Ladyship');
  }

  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * Item #12: Removes physical stage directions enclosed in asterisks (`*pauses, glancing down*`)
 * across both text and spoken modalities while preserving clean paragraph breaks.
 */
export function stripAllStageDirections(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/^\s*\*[^*\n]{1,320}\*\s*$/gm, '')
    .replace(/\*[^*\n]{1,280}\*/g, ' ')
    .replace(/\*/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const TRAILING_ABBREV_RE =
  /\b(?:Mr|Mrs|Ms|Miss|Dr|Prof|Sir|Dame|Rev|Hon|St|No|Nos|Sec|s|ss|v|vs|etc|e\.g|i\.e|approx|Ltd|plc|Inc|Co)\.$/i;

const DANGLING_WORD_RE =
  /\b(?:and|or|but|nor|so|yet|for|that|which|who|whom|whose|because|although|though|while|whilst|whereas|whether|if|unless|until|since|as|than|of|in|to|for|with|on|at|from|by|about|into|through|during|before|after|above|below|between|under|without|within|against|contrary|pursuant|regarding|concerning|the|a|an|this|these|those|my|your|his|her|its|our|their)$/i;

/**
 * Item #1 & #40: Detects whether generated prose terminated cleanly at a genuine sentence boundary
 * (catching mid-word truncations like "made without law", dangling conjunctions/prepositions,
 * trailing commas/colons/hyphens, or trailing honorific abbreviations like "Mr.").
 */
export function isStructurallyCompleteProse(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (trimmed.length < 4) return false;

  // Must end with terminal sentence punctuation (optionally followed by closing quote/bracket)
  if (!/[.!?](?:["'”’)\]]+)?$/.test(trimmed)) {
    return false;
  }

  // Strip trailing closing quotes/brackets to inspect the final token
  const core = trimmed.replace(/["'”’)\]]+$/, '').trim();
  if (TRAILING_ABBREV_RE.test(core)) {
    return false;
  }

  // Ellipsis truncation ("...")
  if (/(?:\.\.\.|…)$/.test(core)) {
    return false;
  }

  const withoutTerminalPunct = core.replace(/[.!?]+$/, '').trim();
  if (!withoutTerminalPunct) return false;
  if (DANGLING_WORD_RE.test(withoutTerminalPunct)) {
    return false;
  }

  return true;
}

/**
 * Item #40: Merges a continuation fragment onto a truncated prefix WITHOUT duplicating overlapped
 * words/characters, and seamlessly joins mid-word cuts (e.g. "made without law" + "ful authority."
 * OR "made without law" + "without lawful authority.").
 */
export function mergeContinuationWithoutDuplication(
  existingPrefix: string,
  rawContinuation: string
): string {
  const prefix = existingPrefix.replace(/\s+$/, '');
  if (!prefix) return rawContinuation.trim();

  let tail = rawContinuation
    .trim()
    .replace(/^\[?(?:CONTINUATION|CONTINUED)\]?:?\s*/i, '')
    .replace(/^(?:\.\.\.|…)\s*/, '');
  if (!tail) return prefix;

  // If the model echoed the entire prefix from the beginning, take only the new suffix
  if (tail.toLowerCase().startsWith(prefix.toLowerCase())) {
    tail = tail.slice(prefix.length).trimStart();
    if (!tail) return prefix;
  }

  // 1. Exact character suffix-prefix overlap check (from longest 220 chars down to 4 chars)
  const maxCharOverlap = Math.min(220, prefix.length, tail.length);
  for (let len = maxCharOverlap; len >= 4; len -= 1) {
    const pSuffix = prefix.slice(prefix.length - len).toLowerCase();
    const tPrefix = tail.slice(0, len).toLowerCase();
    if (pSuffix === tPrefix) {
      const remainder = tail.slice(len);
      return `${prefix}${remainder}`.replace(/[ \t]{2,}/g, ' ').trim();
    }
  }

  // 2. Partial mid-word overlap where prefix ended mid-word (e.g. "... made without law")
  //    and continuation repeated the complete word or preceding words ("without lawful authority" or "lawful authority")
  const prefixWords = prefix.split(/\s+/);
  const tailWords = tail.split(/\s+/);
  const lastPrefixWord = prefixWords[prefixWords.length - 1] || '';
  const cleanLastPrefixWord = lastPrefixWord.replace(/^[^a-z0-9£]+/i, '').toLowerCase();

  if (cleanLastPrefixWord.length >= 2) {
    // Check if prefix's last (possibly partial) word + preceding k words match the start of tailWords
    const maxLookback = Math.min(14, prefixWords.length, tailWords.length);
    for (let k = maxLookback; k >= 1; k -= 1) {
      const pSlice = prefixWords.slice(prefixWords.length - k);
      const tSlice = tailWords.slice(0, k);
      let allMatch = true;
      for (let idx = 0; idx < k; idx += 1) {
        const pw = pSlice[idx]!.toLowerCase();
        const tw = tSlice[idx]!.replace(/[.,;:?!)"'”’]+$/, '').toLowerCase();
        if (idx === k - 1) {
          // Final prefix word may be a truncated prefix of the full word in tail ("law" vs "lawful")
          if (!(tw === pw || (pw.length >= 2 && tw.startsWith(pw)))) {
            allMatch = false;
            break;
          }
        } else if (pw !== tw) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        const keptPrefix = prefixWords.slice(0, prefixWords.length - k).join(' ');
        return keptPrefix ? `${keptPrefix} ${tail}`.trim() : tail.trim();
      }
    }
  }

  // 3. Direct mid-word suffix completion ("... made without law" + "ful authority and acted corruptly.")
  const prefixEndsWithLetter = /[a-zA-Z]$/.test(prefix);
  const firstTailWord = (tailWords[0] || '').replace(/[.,;:?!)"'”’]+$/, '');
  const COMMON_STANDALONE_SHORT_WORDS = new Set([
    'a',
    'an',
    'as',
    'at',
    'be',
    'by',
    'do',
    'for',
    'go',
    'he',
    'if',
    'in',
    'is',
    'it',
    'me',
    'my',
    'no',
    'nor',
    'not',
    'of',
    'on',
    'or',
    'our',
    'she',
    'so',
    'the',
    'to',
    'up',
    'us',
    'was',
    'we',
    'who',
    'yet',
    'you',
    'and',
    'are',
    'but',
    'can',
    'did',
    'had',
    'has',
    'her',
    'him',
    'his',
    'how',
    'its',
    'let',
    'may',
    'now',
    'out',
    'own',
    'put',
    'saw',
    'say',
    'see',
    'set',
    'ten',
    'too',
    'two',
    'use',
    'way',
    'why',
    'that',
    'this',
    'with',
    'from',
    'have',
    'were',
    'what',
    'when',
    'will',
    'your',
    'then',
    'than',
    'them',
    'they',
    'into',
    'only',
    'over',
    'such',
    'upon',
    'very',
  ]);
  const COMMON_WORD_SUFFIX_FRAGMENTS =
    /^(?:ful|fully|less|ness|ment|ments|tion|tions|sion|sions|able|ible|ally|ical|ically|ing|ings|ed|er|ers|est|ly|ity|ities|ive|ively|ous|ously|ance|ence|ant|ent|ward|wards|wise)$/i;

  if (
    prefixEndsWithLetter &&
    /^[a-z]/.test(firstTailWord) &&
    !COMMON_STANDALONE_SHORT_WORDS.has(firstTailWord.toLowerCase()) &&
    (COMMON_WORD_SUFFIX_FRAGMENTS.test(firstTailWord) || firstTailWord.length <= 3)
  ) {
    return `${prefix}${tail}`;
  }

  // 4. Punctuation-initial continuation (", and acted corruptly.") vs normal word continuation
  const separator = /^[,.;:?!)"'”’\]-]/.test(tail) ? '' : ' ';
  return `${prefix}${separator}${tail}`.replace(/[ \t]{2,}/g, ' ').trim();
}

export function countSpokenWords(text: string): number {
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter((tok) => /[a-zA-Z0-9£]/.test(tok));
  return tokens.length;
}

/**
 * Item #1 & #40: Splits long speeches or full Written Judgments into natural paragraph/sentence
 * chunks (`<= maxSegmentChars`) with ZERO dropped characters or words.
 */
export function splitTextIntoSpeechSegments(
  fullText: string,
  maxSegmentChars = 1450
): string[] {
  const cleaned = stripAllStageDirections(fullText)
    .replace(/\r\n/g, '\n')
    .trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxSegmentChars) return [cleaned];

  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const atomicUnits: string[] = [];
  for (const para of paragraphs) {
    if (para.length <= maxSegmentChars) {
      atomicUnits.push(para);
      continue;
    }
    // Split long paragraph along sentence boundaries
    const sentences = para
      .split(/(?<=[.!?](?:["'”’)\]]+)?)\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sent of sentences) {
      if (sent.length <= maxSegmentChars) {
        atomicUnits.push(sent);
      } else {
        // Split extra-long clause along semicolons/commas/spaces without ever dropping words
        const words = sent.split(/\s+/);
        let cur = '';
        for (const w of words) {
          const next = cur ? `${cur} ${w}` : w;
          if (next.length > maxSegmentChars && cur) {
            atomicUnits.push(cur);
            cur = w;
          } else {
            cur = next;
          }
        }
        if (cur) atomicUnits.push(cur);
      }
    }
  }

  // Pack adjacent atomic units up to `maxSegmentChars`
  const segments: string[] = [];
  let current = '';
  for (const unit of atomicUnits) {
    const candidate = current ? `${current} ${unit}` : unit;
    if (candidate.length <= maxSegmentChars) {
      current = candidate;
    } else {
      if (current) segments.push(current);
      current = unit;
    }
  }
  if (current) segments.push(current);

  return segments;
}

const MPEG1_BITRATES_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG2_BITRATES_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MPEG1_SAMPLE_RATES = [44100, 48000, 32000, 0];
const MPEG2_SAMPLE_RATES = [22050, 24000, 16000, 0];
const MPEG25_SAMPLE_RATES = [11025, 12000, 8000, 0];

/**
 * Parses an MP3 buffer, strips leading ID3v2 tags, trailing ID3v1 tags, and any initial
 * Xing / Info / VBRI metadata-only frame, returning pure concatenatable MPEG Layer III audio
 * frames along with exact `frameCount` and `durationSec`.
 */
export function extractCleanMpegFrames(mp3Buf: Buffer): {
  frames: Buffer;
  frameCount: number;
  durationSec: number;
} {
  if (!mp3Buf || mp3Buf.length < 128) {
    return { frames: Buffer.alloc(0), frameCount: 0, durationSec: 0 };
  }

  let start = 0;
  let end = mp3Buf.length;

  // Strip leading ID3v2 tag(s)
  while (
    start + 10 <= end &&
    mp3Buf[start] === 0x49 &&
    mp3Buf[start + 1] === 0x44 &&
    mp3Buf[start + 2] === 0x33
  ) {
    const flags = mp3Buf[start + 5] || 0;
    const tagSize =
      ((mp3Buf[start + 6]! & 0x7f) << 21) |
      ((mp3Buf[start + 7]! & 0x7f) << 14) |
      ((mp3Buf[start + 8]! & 0x7f) << 7) |
      (mp3Buf[start + 9]! & 0x7f);
    const footerSize = flags & 0x10 ? 10 : 0;
    start += 10 + tagSize + footerSize;
  }

  // Strip trailing ID3v1 tag ("TAG" at end - 128)
  if (
    end - start >= 128 &&
    mp3Buf[end - 128] === 0x54 &&
    mp3Buf[end - 127] === 0x41 &&
    mp3Buf[end - 126] === 0x47
  ) {
    end -= 128;
  }

  const keptChunks: Buffer[] = [];
  let frameCount = 0;
  let durationSec = 0;
  let pos = start;

  while (pos + 4 <= end) {
    const b0 = mp3Buf[pos]!;
    const b1 = mp3Buf[pos + 1]!;
    if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) {
      pos += 1;
      continue;
    }

    const versionBits = (b1 >> 3) & 0x03; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5, 1=reserved
    const layerBits = (b1 >> 1) & 0x03; // 1=Layer III
    if (versionBits === 1 || layerBits !== 1) {
      pos += 1;
      continue;
    }

    const b2 = mp3Buf[pos + 2]!;
    const bitrateIdx = (b2 >> 4) & 0x0f;
    const sampleRateIdx = (b2 >> 2) & 0x03;
    const padding = (b2 >> 1) & 0x01;

    if (bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) {
      pos += 1;
      continue;
    }

    const isMpeg1 = versionBits === 3;
    const bitrateKbps = isMpeg1
      ? MPEG1_BITRATES_KBPS[bitrateIdx]!
      : MPEG2_BITRATES_KBPS[bitrateIdx]!;
    const sampleRate = isMpeg1
      ? MPEG1_SAMPLE_RATES[sampleRateIdx]!
      : versionBits === 2
        ? MPEG2_SAMPLE_RATES[sampleRateIdx]!
        : MPEG25_SAMPLE_RATES[sampleRateIdx]!;

    if (!bitrateKbps || !sampleRate) {
      pos += 1;
      continue;
    }

    const samplesPerFrame = isMpeg1 ? 1152 : 576;
    const coeff = isMpeg1 ? 144 : 72;
    const frameLen = Math.floor((coeff * bitrateKbps * 1000) / sampleRate) + padding;
    if (frameLen < 24 || pos + frameLen > end) {
      break;
    }

    const frameSlice = mp3Buf.subarray(pos, pos + frameLen);
    // Drop VBR Xing/Info/VBRI header-only frame so concatenated segments report full true duration
    const isMetadataHeaderFrame =
      frameCount === 0 &&
      keptChunks.length === 0 &&
      (frameSlice.includes('Xing') || frameSlice.includes('Info') || frameSlice.includes('VBRI'));

    if (!isMetadataHeaderFrame) {
      keptChunks.push(frameSlice);
      frameCount += 1;
      durationSec += samplesPerFrame / sampleRate;
    }

    pos += frameLen;
  }

  return {
    frames: keptChunks.length > 0 ? Buffer.concat(keptChunks) : Buffer.alloc(0),
    frameCount,
    durationSec,
  };
}

/**
 * Item #40: Verifies that a synthesized audio segment actually rendered the spoken words
 * rather than cutting off prematurely (even brisk speech at ~275 wpm takes >= 0.13s/word).
 */
export function isSpeechSegmentAudioComplete(params: {
  segmentText: string;
  durationSec: number;
  byteLength: number;
}): boolean {
  const words = countSpokenWords(params.segmentText);
  if (params.byteLength < 512 || params.durationSec <= 0.15) {
    return false;
  }
  if (words <= 4) {
    return params.durationSec >= 0.25;
  }
  // Minimum plausible duration floor (~340 wpm extreme ceiling -> 0.176s/word; use 0.12s/word safety floor)
  const minPlausibleSec = Math.max(0.6, words * 0.115);
  return params.durationSec >= minPlausibleSec;
}

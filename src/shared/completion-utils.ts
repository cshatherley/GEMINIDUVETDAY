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
  const hasExplicitMaleTitle = /^(?:mr|sir|lord)\b/i.test(name) || /\b(?:mr|lord)\s+justice\b/i.test(name);
  const hasExplicitFemaleTitle =
    /^(?:mrs|ms|miss|dame|lady)\b/i.test(name) ||
    /\b(?:mrs|ms|dame|lady)\s+justice\b/i.test(name) ||
    (!hasExplicitMaleTitle &&
      /\bjustice\s+(?:evelyn|eleanor|harriet|clara|rosalind|margaret|victoria|elizabeth|catherine|fiona|sarah|helen|helena|priya|nora|patricia|claire|alice|beatrice|charlotte|diana|edith|florence|grace|hannah|iris|judith|katherine|louise|martha|naomi|olivia|penelope|rachel|sophie|susan|theresa|vivian)\b/i.test(
        name
      ));
  if (hasExplicitFemaleTitle) {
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
 * Review Point 1 & A6: Never delete words from anything the player typed, pasted, or dictated.
 * Inserts a single space where one or more asterisks sit directly between two alphanumeric/currency
 * characters (so "mine*and*" becomes "mine and", not "mineand"), and removes remaining asterisks.
 */
export function sanitizePlayerSubmittedText(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/(?<=[A-Za-z0-9£])\*+(?=[A-Za-z0-9£])/g, ' ')
    .replace(/\*+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * A6: Written judgments MUST NEVER have any words deleted.
 * Unwraps markdown bold/italic asterisks cleanly while inserting a space if asterisks sat directly
 * between two letters or digits, preserving 100% of the Judge's words.
 */
export function unwrapJudgmentMarkdownPreservingAllWords(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/(?<=[A-Za-z0-9£])\*+(?=[A-Za-z0-9£])/g, ' ')
    .replace(/\*+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SINGLE_WORD_STAGE_CUE_RE =
  /^(?:pauses?|pausing|sighs?|sighing|nods?|nodding|hesitates?|frowns?|blinks?|coughs?|swallows?|inhales?|exhales?|grimaces?|winces?|chuckles?|shrugs?|stammers?|beat|silence)$/i;

const MULTI_WORD_STAGE_CUE_RE =
  /^(?:(?:he|she|they|the\s+witness|counsel)\s+)?(?:pauses?(?:,\s+|\s+(?:briefly|for\s+a\s+moment|before|and)\b)|pausing\b|sighs?\b|sighing\b|glances?\s+(?:down|up|at|over|across|toward|towards|back|around)\b|glancing\s+(?:down|up|at|over|across|toward|towards|back|around)\b|looks?\s+(?:down|up|away|around|over|across|back|at\s+(?:the|his|her|their|counsel|doc|exhibit|page))\b|looking\s+(?:down|up|away|around|over|across|back|uncomfortable|uneasy|visibly|at\s+(?:the|his|her|their|counsel|doc|exhibit|page))\b|clears?\s+(?:(?:his|her|their)\s+)?throat\b|shifts?\s+(?:uncomfortably|uneasily|in\s+(?:his|her|their)\s+(?:seat|chair)|(?:his|her|their)\s+weight)\b|shifting\s+(?:uncomfortably|uneasily|in\s+(?:his|her|their)\s+(?:seat|chair))\b|leans?\s+(?:forward|back|closer|over|in\s+toward|into\s+the\s+mic)\b|leaning\s+(?:forward|back|closer|over|into\s+the\s+mic)\b|nods?\s+(?:slowly|briefly|once|toward|at)\b|nodding\b|shakes?\s+(?:(?:his|her|their)\s+)?head\b|hesitates?(?:,\s+|\s+(?:briefly|for\s+a\s+moment|before)\b)|hesitating\b|fumbles?\s+(?:with|for)\b|fumbling\s+(?:with|for)\b|adjusts?\s+(?:(?:his|her|their|the)\s+)?(?:spectacles|glasses|collar|tie|cuffs|microphone|papers|notes)\b|adjusting\s+(?:(?:his|her|their|the)\s+)?(?:spectacles|glasses|collar|tie|cuffs|microphone|papers|notes)\b|taps?\s+(?:(?:the|his|her|their|a|an)\s+)?(?:desk|lectern|rail|page|margin|table|bar|folder|file|document|paper|pen|fingers?|counter|glass|surface)\b|tapping\s+(?:(?:the|his|her|their|a|an)\s+)?(?:desk|lectern|rail|page|margin|table|bar|folder|file|document|paper|pen|fingers?|counter|glass|surface)\b|stares?\s+(?:at|down|ahead|into|blankly)\b|staring\s+(?:at|down|ahead|into|blankly)\b|frowns?\s+(?:slightly|deeply|at)\b|frowning\b|blinks?\s+(?:twice|rapidly|slowly)\b|blinking\b|swallows?\s+hard\b|swallowing\s+hard\b|inhales?\s+(?:deeply|sharply|slowly)\b|exhales?\s+(?:slowly|quietly|heavily)\b|takes?\s+a\s+(?:deep\s+|slow\s+|steadying\s+|brief\s+)?(?:breath|sip)\b|rubs?\s+(?:(?:his|her|their|the)\s+)?(?:eyes|temples|forehead|chin|hands|neck)\b|rubbing\s+(?:(?:his|her|their|the)\s+)?(?:eyes|temples|forehead|chin|hands|neck)\b|clasps?\s+(?:(?:his|her|their)\s+)?hands\b|clasping\s+(?:(?:his|her|their)\s+)?hands\b|folds?\s+(?:(?:his|her|their)\s+)?(?:arms|hands)\b|folding\s+(?:(?:his|her|their)\s+)?(?:arms|hands)\b|turns?\s+(?:the\s+|a\s+)?page\b|reads?\s+(?:quietly|silently)\s+from\b|points?\s+(?:at|to)\s+(?:the|his|her|their|a|an|doc|exhibit|page|row|line|entry)\b|gestures?\s+(?:toward|towards|at|with)\b|gesturing\s+(?:toward|towards|at|with)\b|coughs?\s+(?:quietly|lightly|into)\b|coughing\b|mutters?\s+under\s+(?:his|her|their)\s+breath\b|muttering\s+under\s+(?:his|her|their)\s+breath\b|whispers?\s+(?:quietly|to)\b|whispering\b|smiles?\s+(?:faintly|thinly|wryly|slightly)\b|grimaces?\s+slightly\b|winces?\s+slightly\b|straightens?\s+(?:up|his|her|their)\b|lowers?\s+(?:(?:his|her|their|the)\s+)?(?:voice|eyes|gaze|head)\b|raises?\s+(?:(?:his|her|their|a)\s+)?(?:voice|eyebrow|eyebrows|hand|hands)\b|voice\s+(?:drops|dropping|lowers|lowering|tightens|trembles|softens|cracks)\b|after\s+a\s+(?:long\s+|brief\s+|short\s+)?(?:pause|silence|beat)\b|speaking\s+(?:quietly|softly|slowly|carefully)\b|in\s+a\s+(?:low|quiet|soft|measured|steady|tight)\s+(?:voice|tone)\b)/i;

/**
 * Determines whether a single-asterisk `*...*` span in AI output is a genuine physical/vocal
 * stage direction (e.g. `*pauses, glancing down at the page*`) rather than emphasis (`*not*`,
 * `*points to*`, `*looks like*`, `*quietly confident*`), a figure/time (`*22:27*`), a legal
 * citation (`*R v. Marchbank*`), or a heading (`*VERDICT: NOT GUILTY*`).
 */
export function isGenuineStageDirectionSpan(rawInner: string): boolean {
  const inner = rawInner.trim();
  if (!inner || inner.length > 320) return false;
  if (inner.includes(':')) return false;
  if (/\b(?:v\.?|vs\.?)\s+[A-Z]/.test(inner) || /^(?:In\s+re|Ex\s+parte)\b/i.test(inner)) {
    return false;
  }

  const words = inner.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 45) return false;
  if (words.length === 1) {
    return SINGLE_WORD_STAGE_CUE_RE.test(words[0]!.replace(/[.,;!?]+$/g, ''));
  }
  return MULTI_WORD_STAGE_CUE_RE.test(inner);
}

/**
 * Item #12, Review Point 1 & A6: For AI-generated non-judgment text, unwraps `**bold**` / `***bold-italic***`
 * first while keeping all words, removes only genuine physical `*stage directions*` (preserving emphasis
 * like `*not*`, `*points to*`, `*looks like*`, `*quietly confident*`, or `*R v. Marchbank*`), and cleans
 * stray asterisk characters cleanly without gluing adjacent words together.
 */
export function stripAllStageDirections(rawText: string): string {
  if (!rawText) return '';

  // 1. Unwrap **bold** and ***bold-italic*** while keeping 100% of the inner words
  let out = rawText.replace(/\*{2,}([^*\n]+?)\*{2,}/g, '$1');

  // 2. Remove standalone lines that are genuine single-asterisk stage directions
  out = out.replace(/^[ \t]*\*([^*\n]{1,320})\*[ \t]*$/gm, (_full, inner: string) =>
    isGenuineStageDirectionSpan(inner) ? '' : inner.trim()
  );

  // 3. Handle inline single-asterisk spans: drop genuine stage directions, unwrap emphasis/case names
  out = out.replace(
    /([A-Za-z0-9£]?)\*([^*\n]{1,320})\*([A-Za-z0-9£]?)/g,
    (_full, leftCh: string, inner: string, rightCh: string) => {
      if (isGenuineStageDirectionSpan(inner)) {
        return leftCh && rightCh ? `${leftCh} ${rightCh}` : `${leftCh} ${rightCh}`.trim() ? `${leftCh}${rightCh ? ` ${rightCh}` : ' '}` : ' ';
      }
      const sepLeft = leftCh ? `${leftCh} ` : '';
      const sepRight = rightCh ? ` ${rightCh}` : '';
      return `${sepLeft}${inner}${sepRight}`;
    }
  );

  // 4. Clean any remaining unmatched asterisk characters without gluing letters/digits together
  return out
    .replace(/(?<=[A-Za-z0-9£])\*+(?=[A-Za-z0-9£])/g, ' ')
    .replace(/\*+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Review Point 1 & A6: Prepares the exact final judgment text sent to TTS synthesis without ever
 * deleting words from the Judge's written judgment, and checks for the explicit spoken verdict line
 * AFTER unwrapping markdown asterisks.
 */
export function prepareFinalSpokenJudgmentText(
  fullWrittenJudgment: string,
  verdictOutcome: 'GUILTY' | 'NOT_GUILTY'
): string {
  const cleaned = unwrapJudgmentMarkdownPreservingAllWords(fullWrittenJudgment);
  const tail = cleaned.slice(-260);
  const hasExplicitVerdictLine = /\bverdict\b[\s:—-]*(?:not\s+guilty|guilty)\b/i.test(tail);
  if (hasExplicitVerdictLine) {
    return cleaned;
  }
  return `${cleaned}\n\nVerdict: ${verdictOutcome === 'GUILTY' ? 'Guilty' : 'Not Guilty'}.`;
}

export interface PositionAnchoredMishearing {
  suggestionId: string;
  heardText: string;
  suggestedText: string;
  reason: string;
  matchIndex: number;
  contextBefore?: string;
  contextAfter?: string;
}

function hasWordBoundariesAt(text: string, start: number, len: number): boolean {
  const isWordCh = (ch: string | undefined) => Boolean(ch && /[A-Za-z0-9_]/.test(ch));
  const firstHeardWord = isWordCh(text[start]);
  const lastHeardWord = isWordCh(text[start + len - 1]);
  if (firstHeardWord && start > 0 && isWordCh(text[start - 1])) return false;
  if (lastHeardWord && start + len < text.length && isWordCh(text[start + len])) return false;
  return true;
}

/**
 * A4: Replaces a flagged mishearing strictly at its flagged position (never blindly mutating
 * an earlier identical phrase). If the player edited earlier text in the textarea since STT ran,
 * re-anchors using surrounding context (`contextBefore` / `contextAfter`) or drops the stale suggestion.
 */
export function applyMishearingSuggestionAtPosition<T extends PositionAnchoredMishearing>(
  currentText: string,
  suggestion: T,
  remainingSuggestions: T[] = []
): {
  text: string;
  applied: boolean;
  updatedSuggestions: T[];
} {
  const heard = suggestion.heardText;
  const len = heard.length;
  if (!currentText || !heard) {
    return { text: currentText, applied: false, updatedSuggestions: remainingSuggestions };
  }

  let targetPos = -1;

  // 1. Exact check at the original flagged `matchIndex`
  if (
    suggestion.matchIndex >= 0 &&
    suggestion.matchIndex + len <= currentText.length &&
    currentText.slice(suggestion.matchIndex, suggestion.matchIndex + len).toLowerCase() ===
      heard.toLowerCase() &&
    hasWordBoundariesAt(currentText, suggestion.matchIndex, len)
  ) {
    targetPos = suggestion.matchIndex;
  } else {
    // 2. Text was edited since STT ran: find all word-boundary occurrences of `heardText`
    const escaped = heard.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    const candidates: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(currentText)) !== null) {
      if (hasWordBoundariesAt(currentText, m.index, len)) {
        candidates.push(m.index);
      }
    }

    if (candidates.length === 0) {
      return { text: currentText, applied: false, updatedSuggestions: remainingSuggestions };
    }

    const ctxBefore = (suggestion.contextBefore || '').toLowerCase().trim();
    const ctxAfter = (suggestion.contextAfter || '').toLowerCase().trim();

    if (ctxBefore || ctxAfter) {
      // Score each candidate against the flagged occurrence's surrounding words
      const scored = candidates
        .map((pos) => {
          const actualBefore = currentText
            .slice(Math.max(0, pos - 28), pos)
            .toLowerCase()
            .trim();
          const actualAfter = currentText
            .slice(pos + len, Math.min(currentText.length, pos + len + 28))
            .toLowerCase()
            .trim();
          let score = 0;
          if (ctxBefore && actualBefore.endsWith(ctxBefore.slice(-Math.min(12, ctxBefore.length)))) {
            score += 3;
          }
          if (ctxAfter && actualAfter.startsWith(ctxAfter.slice(0, Math.min(12, ctxAfter.length)))) {
            score += 2;
          }
          return { pos, score, dist: Math.abs(pos - suggestion.matchIndex) };
        })
        .filter((c) => c.score > 0)
        .sort((a, b) => b.score - a.score || a.dist - b.dist);

      if (scored.length > 0) {
        targetPos = scored[0]!.pos;
      }
    } else if (candidates.length === 1) {
      targetPos = candidates[0]!;
    }
  }

  if (targetPos < 0) {
    return { text: currentText, applied: false, updatedSuggestions: remainingSuggestions };
  }

  const nextText = `${currentText.slice(0, targetPos)}${suggestion.suggestedText}${currentText.slice(targetPos + len)}`;
  const delta = suggestion.suggestedText.length - len;
  const updatedSuggestions = remainingSuggestions.map((s) =>
    s.matchIndex > targetPos ? { ...s, matchIndex: s.matchIndex + delta } : { ...s }
  );

  return {
    text: nextText,
    applied: true,
    updatedSuggestions,
  };
}

/**
 * A5: Determines toast feedback for `/retry-speech-audio` so `ok: false` on HTTP 200
 * displays a clear warning rather than falsely announcing "Spoken audio ready."
 */
export function resolveSpeechAudioRetryFeedback(resp: {
  ok: boolean;
  audioUrl?: string;
  audioSynthesisWarning?: string;
}): { level: 'SUCCESS' | 'WARN'; message: string } {
  if (resp.ok === true && Boolean(resp.audioUrl)) {
    return { level: 'SUCCESS', message: 'Spoken audio ready.' };
  }
  return {
    level: 'WARN',
    message:
      resp.audioSynthesisWarning ||
      'Voice synthesis is still unavailable — the written text remains safely locked.',
  };
}

const TRAILING_PERSONAL_TITLE_ABBREV_RE =
  /\b(?:Mr|Mrs|Ms|Miss|Dr|Prof|Sir|Dame|Rev|Hon|St)\.$/i;

/**
 * Item #1, #40 & Review Point 2: Detects whether generated prose terminated at a valid sentence
 * boundary (`.`, `!`, `?`, `...`, or `…`, optionally followed by closing quotes/brackets).
 * Accepts short natural answers ("No."), trailing prepositions ("...what that was about."),
 * and trailing ellipses ("I thought he had gone..."), while catching mid-word or unpunctuated
 * cut-offs ("made without law") and bare trailing honorific titles ("to Mr.").
 */
export function isStructurallyCompleteProse(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed || !/[a-zA-Z0-9]/.test(trimmed)) return false;

  // Must end with terminal punctuation (., !, ?, ..., or …), optionally followed by closing quote/bracket
  if (!/(?:[.!?]|…)(?:["'”’)\]]+)?$/.test(trimmed)) {
    return false;
  }

  // Strip trailing closing quotes/brackets to inspect whether the final token is an unfinished title prefix ("Mr.")
  const core = trimmed.replace(/["'”’)\]]+$/, '').trim();
  if (!/(?:\.\.\.|…)$/.test(core) && TRAILING_PERSONAL_TITLE_ABBREV_RE.test(core)) {
    return false;
  }

  const withoutTerminalPunct = core.replace(/(?:[.!?]|…)+$/, '').trim();
  if (!withoutTerminalPunct) return false;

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
  maxSegmentChars = 1450,
  options?: { preserveAllWords?: boolean }
): string[] {
  const cleaned = (
    options?.preserveAllWords
      ? unwrapJudgmentMarkdownPreservingAllWords(fullText)
      : stripAllStageDirections(fullText)
  )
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

/**
 * Section A (#1): Full-sentence prosody flushing for Fish Live 3 Duplex.
 *
 * Replaces the previous `pendingClause.length >= 24 && /[\s.,?!]$/.test(...)` check (which broke
 * spoken prose on EVERY space after 24 chars into choppy 4-word fragments) with complete-sentence
 * flushing so Fish `live-3` synthesizes full British sentence intonation contours naturally.
 */
const TRAILING_ABBREVIATION_RE =
  /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|Sir|St|Hon|Rev|Sgt|Insp|Det|Supt|Capt|Col|Gen|No|Ref|Doc|Ex|Fig|Sec|Art|Vol|vs?|Ltd|Plc|Co|Inc|Jr|Sr|[A-Z])\.\s*$/;

export function shouldFlushDuplexSentenceChunk(pendingClause: string): boolean {
  if (!pendingClause) return false;
  const trimmedEnd = pendingClause.trimEnd();
  if (trimmedEnd.length < 22) return false;

  // 1. Complete sentence boundary (. ! ? optionally followed by closing quote/paren and whitespace)
  if (/[.?!]["'”’)\]]?\s*$/.test(pendingClause) && !TRAILING_ABBREVIATION_RE.test(pendingClause)) {
    return true;
  }

  // 2. Long multi-clause sentence (>165 chars) ending on a natural clause pause (, ; —) with trailing space
  if (pendingClause.length >= 165 && /[,;—–]["'”’)\]]?\s+$/.test(pendingClause)) {
    return true;
  }

  // 3. Safety ceiling for very long unpunctuated run-ons (>380 chars) ending on whitespace
  if (pendingClause.length >= 380 && /\s$/.test(pendingClause)) {
    return true;
  }

  return false;
}

/**
 * Section A (#4): Prompt directive + deterministic post-generation rewording for the 8 English
 * homographs (`records`, `object`, `present`, `contest`, `conduct`, `read`, `lead`, `minute`)
 * that TTS engines can mispronounce. Applied identically BEFORE persisting screen text AND before
 * voice synthesis so screen text and spoken audio ALWAYS match 100%.
 *
 * NOTE: Never run on player-submitted text (`sanitizePlayerSubmittedText` preserves player words).
 */
export const COURTROOM_HOMOGRAPH_AVOIDANCE_RULE =
  'PRONUNCIATION CLARITY RULE: Avoid ambiguous two-way homographs ("records", "object", "present", "contest", "conduct", "read", "lead", "minute"). Use clear courtroom wording instead (e.g., "the log shows" or "the files", "raise an objection" or "item", "in attendance" or "put forward", "dispute", "behaviour" or "carry out", "perused" or "looked through", "senior" or "inquiry", "brief" or "tiny") so spoken audio and written transcript match unambiguously.';

function matchCaseFirstLetter(source: string, replacement: string): string {
  if (!source || !replacement) return replacement;
  if (source === source.toUpperCase() && source.length > 1) {
    return replacement.toUpperCase();
  }
  const first = source[0]!;
  if (first >= 'A' && first <= 'Z') {
    return replacement[0]!.toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

export function rewordCourtroomHomographs(rawText: string): string {
  if (!rawText) return '';
  let out = rawText;

  // 1. "records" (verb /rɪˈkɔːdz/ vs plural noun /ˈrɛkɔːdz/)
  out = out.replace(
    /\b(it|this|that|which|what|who|export|table|entry|book|ledger|sheet|page|log|file|register|system|portal|document|statement|note|receipt|camera|device|meter|sensor|chart)\s+(records)\b/gi,
    (_m, subj: string, verb: string) => `${subj} ${matchCaseFirstLetter(verb, 'logs')}`
  );
  out = out.replace(
    /\b(the|these|those|our|their|his|her|its|official|server|audit|phone|telephone|call|bank|medical|hospital|harbour|shipping|custody|lodge|portal|system|access|financial|billing|personnel|employment|attendance|maintenance|police|written|digital|contemporaneous|public|municipal)\s+(records)\s+(show|indicate|confirm|establish|prove|demonstrate|reveal|reflect|place|suggest)\b/gi,
    (_m, det: string, noun: string, v: string) =>
      `${det} ${matchCaseFirstLetter(noun, 'logs')} ${v}`
  );
  out = out.replace(
    /\b(audit|server|phone|telephone|call|bank|medical|hospital|harbour|shipping|custody|lodge|portal|system|access|financial|billing|personnel|employment|attendance|maintenance|police)\s+(records)\b/gi,
    (_m, mod: string, noun: string) => `${mod} ${matchCaseFirstLetter(noun, 'logs')}`
  );
  out = out.replace(
    /\b(in|from|on|among|within|check|checked|checking|examine|examined|inspect|inspected)\s+(the|our|their|his|her|those|these)\s+(records)\b/gi,
    (_m, prep: string, det: string, noun: string) =>
      `${prep} ${det} ${matchCaseFirstLetter(noun, 'files')}`
  );

  // 2. "minute" (adjective /maɪˈnjuːt/ vs time noun /ˈmɪnɪt/)
  out = out.replace(
    /\b(a|an|any|some|every|each|very|most|such)\s+(minute)\s+(discrepancy|discrepancies|inspection|examination|scrutiny|inquiry|Pause)\b/gi,
    (_m, det: string, adj: string, noun: string) => {
      const cleanDet = /^an$/i.test(det) ? matchCaseFirstLetter(det, 'a') : det;
      return `${cleanDet} ${matchCaseFirstLetter(adj, 'brief')} ${noun}`;
    }
  );
  out = out.replace(
    /\b(a|an|any|some|every|each|very|most|such)?\s*(minute)\s+(detail|details|amount|amounts|trace|traces|fraction|fractions|quantity|quantities|difference|differences|variation|variations|crack|cracks|particle|particles|fragment|fragments|sample|samples|drop|drops|stain|stains)\b/gi,
    (_m, det: string | undefined, adj: string, noun: string) => {
      const prefix = det
        ? `${/^an$/i.test(det) ? matchCaseFirstLetter(det, 'a') : det} `
        : '';
      return `${prefix}${matchCaseFirstLetter(adj, 'tiny')} ${noun}`;
    }
  );

  // 3. "lead" (role/verb /liːd/ vs metal/past /lɛd/)
  out = out.replace(
    /\b(the|a|an|our|their|his|her|its)\s+(lead)\s+(investigator|officer|detective|counsel|barrister|advocate|auditor|engineer|analyst|scientist|pathologist|inspector|witness|architect|author|clinician|surgeon|examiner)\b/gi,
    (_m, det: string, adj: string, role: string) =>
      `${det} ${matchCaseFirstLetter(adj, 'senior')} ${role}`
  );

  // 4. "present" (verb /prɪˈzɛnt/ vs adjective/noun /ˈprɛzənt/)
  out = out.replace(
    /\b(at)\s+(present)\b/gi,
    (_m, _at: string, w: string) => matchCaseFirstLetter(_at, matchCaseFirstLetter(w, 'currently'))
  );
  out = out.replace(
    /\b(was|were|is|are|been|being)\s+(not\s+|never\s+|also\s+|still\s+)?(present)\s+(at|in|inside|during|when|on|outside|near)\b/gi,
    (_m, aux: string, adv: string | undefined, w: string, prep: string) =>
      `${aux} ${adv || ''}${matchCaseFirstLetter(w, 'in attendance')} ${prep}`
  );
  out = out.replace(
    /\b(to|will|would|shall|should|can|could|may|might|must|did\s+not|does\s+not|do\s+not)\s+(present)\s+(a|an|the|this|that|our|their|his|her|any|further)\b/gi,
    (_m, aux: string, v: string, det: string) =>
      `${aux} ${matchCaseFirstLetter(v, 'put forward')} ${det}`
  );
  out = out.replace(
    /\b(logs|files|facts|documents|exhibits|entries|figures)\s+(present)\s+(a|an|the|no|any)\b/gi,
    (_m, subj: string, v: string, det: string) =>
      `${subj} ${matchCaseFirstLetter(v, 'show')} ${det}`
  );

  // 5. "object" (noun /ˈɒbdʒɪkt/ vs verb /əbˈdʒɛkt/)
  out = out.replace(
    /\b(a|an|the|this|that|heavy|blunt|sharp|metal|wooden|solid|small|dark|foreign|physical|unidentified)\s+(object)\b(?!\s+to\b)/gi,
    (_m, det: string, noun: string) => {
      const fixedDet = /^a$/i.test(det) ? matchCaseFirstLetter(det, 'an') : det;
      return `${fixedDet} ${matchCaseFirstLetter(noun, 'item')}`;
    }
  );
  out = out.replace(
    /\b(did\s+not|do\s+not|does\s+not|would\s+not|cannot|never)\s+(object)\s+to\b/gi,
    (_m, aux: string, v: string) =>
      `${aux} ${matchCaseFirstLetter(v, 'raise an objection')} to`
  );

  // 6. "contest" (verb /kənˈtɛst/ vs noun /ˈkɒntɛst/)
  out = out.replace(
    /\b(to|will|would|can|could|may|might|must|shall|should|not|never|do\s+not|does\s+not|did\s+not)\s+(contest)\b/gi,
    (_m, aux: string, v: string) => `${aux} ${matchCaseFirstLetter(v, 'dispute')}`
  );

  // 7. "conduct" (noun /ˈkɒndʌkt/ vs verb /kənˈdʌkt/)
  out = out.replace(
    /\b(his|her|their|my|your|own|such|improper|corrupt|dishonest|professional|personal|official|unlawful|criminal|reckless|careless)\s+(conduct)\b/gi,
    (_m, det: string, noun: string) => `${det} ${matchCaseFirstLetter(noun, 'behaviour')}`
  );
  out = out.replace(
    /\b(to|will|would|can|could|did|shall|should|must)\s+(conduct)\s+(a|an|the|any|further|their|his|her|our)\b/gi,
    (_m, aux: string, v: string, det: string) =>
      `${aux} ${matchCaseFirstLetter(v, 'carry out')} ${det}`
  );

  // 8. "read" (past /rɛd/ vs present /riːd/)
  out = out.replace(
    /\b(have|has|had|having)\s+(never\s+|not\s+|already\s+|carefully\s+|just\s+|also\s+)?(read)\b/gi,
    (_m, aux: string, adv: string | undefined, v: string) =>
      `${aux} ${adv || ''}${matchCaseFirstLetter(v, 'looked through')}`
  );
  out = out.replace(
    /\b(was|were|been|being)\s+(never\s+|not\s+|already\s+)?(read)\s+(out|aloud)\b/gi,
    (_m, aux: string, adv: string | undefined, v: string, dir: string) =>
      `${aux} ${adv || ''}${matchCaseFirstLetter(v, 'spoken')} ${dir}`
  );

  return out;
}

/**
 * Section A (#6): Splits a Written Judgment into:
 * - `reasonsText`: all judicial reasoning paragraphs BEFORE the final verdict pronouncement (with
 *   zero premature Guilty/Not Guilty verdict declaration line), and
 * - `finalVerdictLine`: the final verdict pronouncement delivered AFTER a dramatic pause.
 *
 * Preserves 100% of the Judge's words across `reasonsText + "\n\n" + finalVerdictLine`.
 */
export function splitJudgmentReasonsAndFinalVerdict(
  fullWrittenJudgment: string,
  verdictOutcome: 'GUILTY' | 'NOT_GUILTY'
): {
  reasonsText: string;
  finalVerdictLine: string;
} {
  const prepared = prepareFinalSpokenJudgmentText(fullWrittenJudgment, verdictOutcome);
  const paragraphs = prepared
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const fallbackVerdictLine = `Verdict: ${verdictOutcome === 'GUILTY' ? 'Guilty' : 'Not Guilty'}.`;
  if (paragraphs.length === 0) {
    return { reasonsText: '', finalVerdictLine: fallbackVerdictLine };
  }

  const lastPara = paragraphs[paragraphs.length - 1]!;
  // Case 1: The final paragraph itself begins with "Verdict:" / "Final Verdict:"
  if (/^(?:final\s+)?verdict\b[\s:—-]*/i.test(lastPara) && paragraphs.length > 1) {
    return {
      reasonsText: paragraphs.slice(0, -1).join('\n\n'),
      finalVerdictLine: lastPara,
    };
  }

  // Case 2: The final paragraph ends with a trailing "Verdict: Guilty / Not Guilty..." sentence
  const inlineMatch = lastPara.match(
    /^(.*?)(\s*(?:final\s+)?verdict\b[\s:—-]*(?:not\s+guilty|guilty)\b[\s\S]*)$/i
  );
  if (inlineMatch && inlineMatch[1]!.trim().length > 0) {
    const updatedParas = [...paragraphs.slice(0, -1), inlineMatch[1]!.trim()];
    return {
      reasonsText: updatedParas.join('\n\n'),
      finalVerdictLine: inlineMatch[2]!.trim(),
    };
  }

  return {
    reasonsText: paragraphs.join('\n\n'),
    finalVerdictLine: fallbackVerdictLine,
  };
}

/**
 * Section A (#6): Builds a valid MPEG Layer III zero-energy silent frame buffer matching the exact
 * MPEG version, sample rate, and channel mode of `referenceCleanFrames` (defaulting to Fish `s3-pro`
 * MPEG-1 Layer III 192 kbps 44.1 kHz mono `0xff 0xfb 0xb0 0xc4`) so a genuine ~1.4s judicial pause
 * precedes the final spoken verdict pronouncement without decoder glitches.
 */
export function buildSilentMp3FramesBuffer(
  pauseDurationSec = 1.4,
  referenceCleanFrames?: Buffer
): { frames: Buffer; durationSec: number } {
  let b0 = 0xff;
  let b1 = 0xfb; // MPEG-1 Layer III no-CRC
  let b2 = 0xb0; // 192 kbps, 44100 Hz, padding=0
  let b3 = 0xc4; // Mono

  if (
    referenceCleanFrames &&
    referenceCleanFrames.length >= 4 &&
    referenceCleanFrames[0] === 0xff &&
    (referenceCleanFrames[1]! & 0xe0) === 0xe0
  ) {
    b0 = 0xff;
    b1 = referenceCleanFrames[1]! | 0x01; // Ensure protection_bit=1 (no CRC bytes needed)
    b2 = referenceCleanFrames[2]! & ~0x02; // Clear padding bit for exact deterministic frame length
    b3 = referenceCleanFrames[3]!;
  }

  const versionBits = (b1 >> 3) & 0x03;
  const isMpeg1 = versionBits === 3;
  const bitrateIdx = (b2 >> 4) & 0x0f;
  const srIdx = (b2 >> 2) & 0x03;
  const bitrateKbps =
    (isMpeg1 ? MPEG1_BITRATES_KBPS[bitrateIdx] : MPEG2_BITRATES_KBPS[bitrateIdx]) || 192;
  const sampleRate =
    (isMpeg1
      ? MPEG1_SAMPLE_RATES[srIdx]
      : versionBits === 2
        ? MPEG2_SAMPLE_RATES[srIdx]
        : MPEG25_SAMPLE_RATES[srIdx]) || 44100;
  const samplesPerFrame = isMpeg1 ? 1152 : 576;
  const coeff = isMpeg1 ? 144 : 72;
  const frameLen = Math.max(36, Math.floor((coeff * bitrateKbps * 1000) / sampleRate));
  const frameDurationSec = samplesPerFrame / sampleRate;
  const count = Math.max(1, Math.round(pauseDurationSec / frameDurationSec));

  const singleFrame = Buffer.alloc(frameLen, 0);
  singleFrame[0] = b0;
  singleFrame[1] = b1;
  singleFrame[2] = b2;
  singleFrame[3] = b3;
  // Remaining side-info and main_data bytes = 0x00 (main_data_begin=0, part2_3_length=0 -> pure silence)

  return {
    frames: Buffer.concat(Array.from({ length: count }, () => singleFrame)),
    durationSec: count * frameDurationSec,
  };
}


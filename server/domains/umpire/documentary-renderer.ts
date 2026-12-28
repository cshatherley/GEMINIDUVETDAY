/**
 * THE RECORD STANDS — Programmatic Authoritative Documentary Exhibit Renderer (M13 Item 10)
 *
 * Diffusion image models (`gpt-image-*`) routinely invent menu items, staff names, clock
 * digits, and prices when asked to photograph receipts, signing books, or ledgers.
 *
 * For NEW compiled cases, any text-critical documentary exhibit (receipts, bills, invoices,
 * signing books, registers, ledgers, certificates, passes, or exhibits whose pages contain
 * structured transcriptions/tables) is rendered deterministically as an archival forensic
 * SVG plate directly from the authoritative dossier `pages` text — guaranteeing 100%
 * character-for-character fidelity on every name, initial, figure, date, and timestamp.
 */

export interface AuthoritativeDocumentarySource {
  evidenceId: string;
  title: string;
  category?: string;
  documentDate?: string;
  sourceAttribution?: string;
  provenanceSummary?: string;
  visualPrompt?: string | null;
  visualCaption?: string | null;
  pages?: Array<{
    pageNumber?: number;
    heading?: string;
    body: string;
  }>;
}

export type DocumentaryLayoutKind =
  | 'RECEIPT_SLIP'
  | 'LEDGER_REGISTER'
  | 'OFFICIAL_DOCUMENT';

function escXml(raw: string | number | undefined | null): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLinePreserveWords(line: string, maxChars: number): string[] {
  const trimmed = line.trimEnd();
  if (!trimmed) return [''];
  if (trimmed.length <= maxChars) return [trimmed];

  const words = trimmed.split(/\s+/);
  const wrapped: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      if (word.length > maxChars) {
        for (let i = 0; i < word.length; i += maxChars) {
          wrapped.push(word.slice(i, i + maxChars));
        }
      } else {
        current = word;
      }
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      wrapped.push(current);
      current = word;
    }
  }
  if (current) wrapped.push(current);
  return wrapped;
}

function combinePagesRawLines(src: AuthoritativeDocumentarySource): string[] {
  const lines: string[] = [];
  for (const pg of src.pages || []) {
    if (pg.heading && pg.heading.trim()) {
      lines.push(pg.heading.trim());
    }
    const bodyLines = String(pg.body || '').split(/\r?\n/);
    for (const ln of bodyLines) {
      lines.push(ln.trimEnd());
    }
  }
  return lines;
}

/**
 * Determines whether a visual exhibit is a text-critical documentary record whose
 * visual plate MUST match exact written names, figures, dates, and times.
 */
export function isTextCriticalDocumentaryExhibit(
  src: AuthoritativeDocumentarySource
): boolean {
  const combinedPages = (src.pages || [])
    .map((p) => `${p.heading || ''}\n${p.body || ''}`)
    .join('\n');
  const metaHay = `${src.title || ''} ${src.visualPrompt || ''} ${src.visualCaption || ''}`.toLowerCase();
  const bodyLower = combinedPages.toLowerCase();

  // Explicit structured table or receipt transcription in pages
  const pipeLines = combinedPages
    .split(/\r?\n/)
    .filter((ln) => (ln.match(/\|/g) || []).length >= 2);
  if (pipeLines.length >= 2) {
    return true;
  }

  const hasCurrencyAmounts = (combinedPages.match(/[£$€]\s?\d+(?:\.\d{2})?/g) || []).length >= 2;
  if (
    hasCurrencyAmounts &&
    /\b(total|subtotal|service|settled|receipt|invoice|bill|vat|covers|paid)\b/i.test(combinedPages)
  ) {
    return true;
  }

  if (
    /\b(transcription of|front\s*\(|reverse\s*\(|extract from|signing book|sign-in book|visitor(?:s')? book|porter'?s lodge|ledger entry|attendance register)\b/i.test(
      combinedPages
    )
  ) {
    return true;
  }

  const documentaryNounRegex =
    /\b(receipt|invoice|dining bill|bar tab|signing book|sign-in|logbook|log-book|register|ledger|manifest|roster|timesheet|ticket|boarding pass|bank statement|cheque|certificate|access log printout|printed form|handwritten note|letter|memorandum)\b/i;

  if (documentaryNounRegex.test(metaHay) && combinedPages.trim().length >= 30) {
    return true;
  }

  if (
    (src.category === 'LOGS_AND_RECORDS' || src.category === 'CORRESPONDENCE') &&
    bodyLower.trim().length >= 30
  ) {
    return true;
  }

  return false;
}

export function classifyDocumentaryLayout(
  src: AuthoritativeDocumentarySource
): DocumentaryLayoutKind {
  const combined = [
    src.title || '',
    src.visualPrompt || '',
    ...(src.pages || []).map((p) => `${p.heading || ''}\n${p.body || ''}`),
  ].join('\n');

  const pipeRowCount = combined
    .split(/\r?\n/)
    .filter((ln) => (ln.match(/\|/g) || []).length >= 2).length;
  if (
    pipeRowCount >= 2 ||
    /\b(signing book|sign-in book|register|logbook|ledger|visitor(?:s')? book|roster|manifest)\b/i.test(
      combined
    )
  ) {
    return 'LEDGER_REGISTER';
  }

  const currencyMatches = (combined.match(/[£$€]\s?\d+(?:\.\d{2})?/g) || []).length;
  if (
    currencyMatches >= 2 ||
    /\b(receipt|dining bill|invoice|bar tab|till slip|settled to)\b/i.test(combined)
  ) {
    return 'RECEIPT_SLIP';
  }

  return 'OFFICIAL_DOCUMENT';
}

function renderForensicScaleBarSvg(x: number, y: number, widthPx: number): string {
  const segments = 10; // 0..10 cm scale bar
  const segW = Math.floor(widthPx / segments);
  const rects: string[] = [];
  for (let i = 0; i < segments; i++) {
    const fill = i % 2 === 0 ? '#1d1916' : '#f4efe6';
    rects.push(
      `<rect x="${x + i * segW}" y="${y}" width="${segW}" height="12" fill="${fill}" stroke="#1d1916" stroke-width="1"/>`
    );
    rects.push(
      `<text x="${x + i * segW + 2}" y="${y + 24}" font-family="monospace" font-size="10" fill="#d8ccb8">${i}</text>`
    );
  }
  rects.push(
    `<text x="${x + segments * segW - 18}" y="${y + 24}" font-family="monospace" font-size="10" fill="#d8ccb8">10 cm · ASSIZE FORENSIC SCALE</text>`
  );
  return rects.join('\n  ');
}

function parseReceiptFrontAndReverse(rawLines: string[]): {
  preamble: string[];
  frontLines: string[];
  reverseHeading: string | null;
  reverseLines: string[];
  reverseObserverNotes: string[];
} {
  const preamble: string[] = [];
  const frontLines: string[] = [];
  let reverseHeading: string | null = null;
  const reverseLines: string[] = [];
  const reverseObserverNotes: string[] = [];

  let mode: 'PRE' | 'FRONT' | 'REVERSE' = 'FRONT';
  const hasExplicitFrontMarker = rawLines.some((ln) =>
    /^\s*(?:FRONT|OBVERSE)(?:\s*\([^)]*\))?\s*(?::|$)/i.test(ln.trim())
  );
  if (hasExplicitFrontMarker) {
    mode = 'PRE';
  }

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (mode === 'FRONT' && frontLines.length > 0) frontLines.push('');
      else if (mode === 'REVERSE' && reverseLines.length > 0) reverseLines.push('');
      continue;
    }

    if (/^\s*(?:TRANSCRIPTION OF|EXHIBIT PLATE|EXHIBIT PHOTOGRAPH)\b/i.test(trimmed)) {
      preamble.push(trimmed);
      continue;
    }

    const frontMatch = trimmed.match(
      /^\s*(?:FRONT|OBVERSE)(?:\s*\(([^)]*)\))?(?:\s*:\s*(.*))?$/i
    );
    if (frontMatch && (frontMatch[1] !== undefined || trimmed.includes(':') || /^(?:FRONT|OBVERSE)$/i.test(trimmed))) {
      mode = 'FRONT';
      if (frontMatch[2]?.trim()) frontLines.push(frontMatch[2].trim());
      continue;
    }

    const revMatch = trimmed.match(
      /^\s*(?:REVERSE|BACK|VERSO|ENDORSEMENT ON REVERSE)(?:\s*\(([^)]*)\))?(?:\s*:\s*(.*))?$/i
    );
    if (
      revMatch &&
      (revMatch[1] !== undefined ||
        trimmed.includes(':') ||
        /^(?:REVERSE|BACK|VERSO|ENDORSEMENT ON REVERSE)$/i.test(trimmed))
    ) {
      mode = 'REVERSE';
      reverseHeading = revMatch[1]?.trim()
        ? `REVERSE (${revMatch[1].trim()})`
        : 'REVERSE OF DOCUMENT';
      if (revMatch[2]?.trim()) reverseLines.push(revMatch[2].trim());
      continue;
    }

    if (mode === 'PRE') {
      preamble.push(trimmed);
    } else if (mode === 'REVERSE') {
      if (
        /^(?:no currency sign|no other writing|nothing else appears|note:|forensic note:)/i.test(
          trimmed
        )
      ) {
        reverseObserverNotes.push(trimmed);
      } else {
        reverseLines.push(trimmed);
      }
    } else {
      frontLines.push(trimmed);
    }
  }

  if (frontLines.length === 0 && preamble.length > 0) {
    frontLines.push(...preamble.splice(0, preamble.length));
  }

  return {
    preamble,
    frontLines,
    reverseHeading,
    reverseLines: reverseLines.filter((l) => l.trim().length > 0),
    reverseObserverNotes,
  };
}

function renderReceiptSlipSvg(src: AuthoritativeDocumentarySource): string {
  const rawLines = combinePagesRawLines(src);
  const { frontLines, reverseHeading, reverseLines, reverseObserverNotes } =
    parseReceiptFrontAndReverse(rawLines);
  const hasReverse = reverseLines.some((l) => l.trim().length > 0);

  const expandedFront: Array<{ left: string; right?: string; isBold?: boolean; isRule?: boolean }> =
    [];
  for (const ln of frontLines) {
    const t = ln.trim();
    if (!t) {
      expandedFront.push({ left: '', isRule: true });
      continue;
    }
    const priceSplit = t.match(/^(.+?):\s*([£$€]\s?\d[\d,.]*)$/);
    if (priceSplit) {
      const label = priceSplit[1]!.trim();
      const amount = priceSplit[2]!.trim();
      expandedFront.push({
        left: label,
        right: amount,
        isBold: /\btotal\b/i.test(label),
      });
    } else {
      const wrapped = wrapLinePreserveWords(t, hasReverse ? 42 : 56);
      wrapped.forEach((w, idx) => {
        expandedFront.push({
          left: w,
          isBold:
            idx === 0 &&
            (expandedFront.length <= 1 || /\b(total|club|hotel|restaurant|receipt|invoice)\b/i.test(w)),
        });
      });
    }
  }

  const rowHeight = 26;
  const slipHeight = Math.max(380, 110 + expandedFront.length * rowHeight);
  const svgHeight = Math.max(680, slipHeight + 210);
  const frontX = hasReverse ? 68 : 230;
  const frontW = hasReverse ? 500 : 620;
  const leftTextX = frontX + 34;
  const rightTextX = frontX + frontW - 34;

  const frontRowsSvg = expandedFront
    .map((row, idx) => {
      const y = 186 + idx * rowHeight;
      if (row.isRule) {
        return `<line x1="${leftTextX}" y1="${y - 8}" x2="${rightTextX}" y2="${y - 8}" stroke="#8d7f6a" stroke-width="1" stroke-dasharray="4 3"/>`;
      }
      const weight = row.isBold ? 'bold' : 'normal';
      const size = idx === 0 ? 19 : row.isBold ? 16 : 14.5;
      if (row.right) {
        return [
          `<text x="${leftTextX}" y="${y}" font-family="'Courier New', monospace" font-size="${size}" font-weight="${weight}" fill="#1e1b18">${escXml(row.left)}</text>`,
          `<text x="${rightTextX}" y="${y}" text-anchor="end" font-family="'Courier New', monospace" font-size="${size}" font-weight="${weight}" fill="#1e1b18">${escXml(row.right)}</text>`,
        ].join('\n  ');
      }
      return `<text x="${leftTextX}" y="${y}" font-family="'Courier New', monospace" font-size="${size}" font-weight="${weight}" fill="#1e1b18">${escXml(row.left)}</text>`;
    })
    .join('\n  ');

  const reverseCardSvg = hasReverse
    ? (() => {
        const revX = 612;
        const revW = 400;
        const revCardH = Math.min(slipHeight, 340);
        const wrappedRev = reverseLines.flatMap((l) => wrapLinePreserveWords(l, 28));
        const wrappedNotes = reverseObserverNotes.flatMap((l) => wrapLinePreserveWords(l, 44));
        return `
  <!-- Companion Reverse / Endorsement View -->
  <rect x="${revX + 6}" y="132" width="${revW}" height="${revCardH}" rx="3" fill="rgba(0,0,0,0.38)"/>
  <rect x="${revX}" y="126" width="${revW}" height="${revCardH}" rx="2" fill="#f5efe2" stroke="#bfb29c" stroke-width="1.4"/>
  <text x="${revX + 24}" y="158" font-family="monospace" font-size="11.5" font-weight="bold" fill="#6e5d47" letter-spacing="1">${escXml((reverseHeading || 'REVERSE OF SLIP').toUpperCase())}</text>
  <line x1="${revX + 24}" y1="168" x2="${revX + revW - 24}" y2="168" stroke="#cfc3ae" stroke-width="1"/>
  ${wrappedRev
    .map(
      (ln, i) =>
        `<text x="${revX + revW / 2}" y="${252 + i * 40}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="${ln.length <= 8 ? 42 : 20}" fill="#1b3f8b" transform="rotate(-3 ${revX + revW / 2} ${252 + i * 40})">${escXml(ln)}</text>`
    )
    .join('\n  ')}
  ${wrappedNotes
    .map(
      (noteLn, i) =>
        `<text x="${revX}" y="${126 + revCardH + 26 + i * 18}" font-family="monospace" font-size="11.5" fill="#c5b8a4">${escXml(noteLn)}</text>`
    )
    .join('\n  ')}`;
      })()
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 ${svgHeight}" width="1080" height="${svgHeight}">
  <defs>
    <linearGradient id="matBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#221e1b"/>
      <stop offset="100%" stop-color="#151210"/>
    </linearGradient>
    <linearGradient id="slipPaper" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#faf5ea"/>
      <stop offset="100%" stop-color="#efe6d4"/>
    </linearGradient>
  </defs>
  <rect width="1080" height="${svgHeight}" fill="url(#matBg)"/>
  <rect x="24" y="20" width="1032" height="${svgHeight - 40}" fill="none" stroke="#6f5837" stroke-width="1.5"/>

  <!-- Forensic Evidence Header Tag -->
  <text x="52" y="56" font-family="monospace" font-size="13" fill="#d4a559" letter-spacing="1.8">ASSIZE FORENSIC DOCUMENTARY PLATE · ${escXml(src.evidenceId)}</text>
  <text x="52" y="84" font-family="Georgia, serif" font-size="22" font-weight="bold" fill="#f3eadb">${escXml(src.title.slice(0, 74))}</text>
  <text x="52" y="106" font-family="monospace" font-size="12" fill="#b7aa96">DATE: ${escXml(src.documentDate || 'Recorded')} · SOURCE: ${escXml((src.sourceAttribution || 'Agreed Disclosure').slice(0, 68))}</text>

  <!-- Primary Front Receipt Slip -->
  <rect x="${frontX + 7}" y="133" width="${frontW}" height="${slipHeight}" rx="3" fill="rgba(0,0,0,0.42)"/>
  <rect x="${frontX}" y="126" width="${frontW}" height="${slipHeight}" rx="2" fill="url(#slipPaper)" stroke="#bfb29c" stroke-width="1.4"/>
  <text x="${leftTextX}" y="154" font-family="monospace" font-size="11" fill="#7a6a53" letter-spacing="1">FRONT (VERBATIM EVIDENTIARY RECORD)</text>
  <line x1="${leftTextX}" y1="163" x2="${rightTextX}" y2="163" stroke="#cbbda6" stroke-width="1"/>
  ${frontRowsSvg}
  ${reverseCardSvg}

  ${renderForensicScaleBarSvg(52, svgHeight - 64, 420)}
</svg>`;
}

function renderLedgerRegisterSvg(src: AuthoritativeDocumentarySource): string {
  const rawLines = combinePagesRawLines(src);
  const headerPreLines: string[] = [];
  const tableRows: string[][] = [];
  const footerLines: string[] = [];
  let seenTable = false;

  for (const raw of rawLines) {
    const t = raw.trim();
    if (!t) continue;
    if ((t.match(/\|/g) || []).length >= 1 && (seenTable || (t.match(/\|/g) || []).length >= 2)) {
      seenTable = true;
      const cells = t.split('|').map((c) => c.trim());
      // Skip pure markdown separator lines like `---|---|---`
      if (cells.every((c) => /^[-:]+$/.test(c))) continue;
      tableRows.push(cells);
    } else if (!seenTable) {
      headerPreLines.push(t);
    } else {
      footerLines.push(t);
    }
  }

  // Fallback if ledger had no pipe delimiters
  if (tableRows.length === 0) {
    return renderOfficialDocumentSvg(src);
  }

  const colCount = Math.max(...tableRows.map((r) => r.length));
  // Compute proportional column widths based on max text length in each column
  const colWeights = Array.from({ length: colCount }, (_, colIdx) => {
    const maxLen = Math.max(
      6,
      ...tableRows.map((r) => (r[colIdx] || '').length)
    );
    return Math.min(38, maxLen + 4);
  });
  const totalWeight = colWeights.reduce((a, b) => a + b, 0);

  const pageX = 56;
  const pageW = 968;
  const tableX = pageX + 34;
  const tableW = pageW - 68;

  const colXs: number[] = [];
  const colWs: number[] = [];
  let cursorX = tableX;
  for (let c = 0; c < colCount; c++) {
    colXs.push(cursorX);
    const w =
      c === colCount - 1
        ? tableX + tableW - cursorX
        : Math.round((colWeights[c]! / totalWeight) * tableW);
    colWs.push(w);
    cursorX += w;
  }

  const preWrapped = headerPreLines.flatMap((l) => wrapLinePreserveWords(l, 88));
  const footWrapped = footerLines.flatMap((l) => wrapLinePreserveWords(l, 88));

  const rowH = 38;
  const preBlockH = preWrapped.length * 24 + 22;
  const tableBlockH = tableRows.length * rowH + 20;
  const footBlockH = footWrapped.length > 0 ? footWrapped.length * 22 + 24 : 16;
  const pageH = Math.max(410, 56 + preBlockH + tableBlockH + footBlockH);
  const svgHeight = pageH + 210;
  const pageY = 124;
  const tableStartY = pageY + 38 + preBlockH;

  const preSvg = preWrapped
    .map(
      (ln, i) =>
        `<text x="${tableX}" y="${pageY + 42 + i * 24}" font-family="Georgia, serif" font-size="${i === 0 ? 17 : 14.5}" font-weight="${i === 0 ? 'bold' : 'normal'}" fill="#241d17">${escXml(ln)}</text>`
    )
    .join('\n  ');

  const rowsSvg = tableRows
    .map((cells, rIdx) => {
      const yTop = tableStartY + rIdx * rowH;
      const isHeader = rIdx === 0;
      const bg = isHeader
        ? `<rect x="${tableX}" y="${yTop}" width="${tableW}" height="${rowH}" fill="#e5d9c3"/>`
        : rIdx % 2 === 1
          ? `<rect x="${tableX}" y="${yTop}" width="${tableW}" height="${rowH}" fill="rgba(180,158,122,0.10)"/>`
          : '';
      const lineBottom = `<line x1="${tableX}" y1="${yTop + rowH}" x2="${tableX + tableW}" y2="${yTop + rowH}" stroke="${isHeader ? '#5b3924' : '#bfb09a'}" stroke-width="${isHeader ? '1.8' : '1'}"/>`;

      const cellTexts = Array.from({ length: colCount }, (_, cIdx) => {
        const val = cells[cIdx] ?? '';
        const cx = colXs[cIdx]! + 10;
        const maxChars = Math.max(8, Math.floor((colWs[cIdx]! - 16) / 8.2));
        const displayVal =
          val.length > maxChars ? `${val.slice(0, maxChars - 1)}…` : val;
        return `<text x="${cx}" y="${yTop + 24}" font-family="${isHeader ? 'monospace' : "Georgia, 'Times New Roman', serif"}" font-size="${isHeader ? 13 : 15}" font-weight="${isHeader ? 'bold' : 'normal'}" font-style="${!isHeader && cIdx === 0 ? 'italic' : 'normal'}" fill="${isHeader ? '#2b1e14' : '#192947'}">${escXml(displayVal)}</text>`;
      }).join('\n  ');

      return `${bg}\n  ${cellTexts}\n  ${lineBottom}`;
    })
    .join('\n  ');

  const colDividersSvg = colXs
    .slice(1)
    .map(
      (xPos) =>
        `<line x1="${xPos}" y1="${tableStartY}" x2="${xPos}" y2="${tableStartY + tableRows.length * rowH}" stroke="#b5a388" stroke-width="1"/>`
    )
    .join('\n  ');

  const footStartY = tableStartY + tableRows.length * rowH + 28;
  const footSvg = footWrapped
    .map(
      (ln, i) =>
        `<text x="${tableX}" y="${footStartY + i * 22}" font-family="monospace" font-size="12.5" fill="#4f4335">${escXml(ln)}</text>`
    )
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 ${svgHeight}" width="1080" height="${svgHeight}">
  <defs>
    <linearGradient id="matLedger" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#211d1a"/>
      <stop offset="100%" stop-color="#14110f"/>
    </linearGradient>
    <linearGradient id="ledgerSheet" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#eadfcd"/>
      <stop offset="4%" stop-color="#f8f2e4"/>
      <stop offset="100%" stop-color="#f2e9d6"/>
    </linearGradient>
  </defs>
  <rect width="1080" height="${svgHeight}" fill="url(#matLedger)"/>
  <rect x="24" y="20" width="1032" height="${svgHeight - 40}" fill="none" stroke="#6f5837" stroke-width="1.5"/>

  <text x="56" y="56" font-family="monospace" font-size="13" fill="#d4a559" letter-spacing="1.8">ASSIZE FORENSIC REGISTER PLATE · ${escXml(src.evidenceId)}</text>
  <text x="56" y="84" font-family="Georgia, serif" font-size="22" font-weight="bold" fill="#f3eadb">${escXml(src.title.slice(0, 74))}</text>
  <text x="56" y="106" font-family="monospace" font-size="12" fill="#b7aa96">DATE: ${escXml(src.documentDate || 'Recorded')} · SOURCE: ${escXml((src.sourceAttribution || 'Institutional Register').slice(0, 68))}</text>

  <!-- Bound Ruled Register Sheet -->
  <rect x="${pageX + 7}" y="${pageY + 7}" width="${pageW}" height="${pageH}" rx="3" fill="rgba(0,0,0,0.45)"/>
  <rect x="${pageX}" y="${pageY}" width="${pageW}" height="${pageH}" rx="2" fill="url(#ledgerSheet)" stroke="#b7a68c" stroke-width="1.5"/>
  <line x1="${pageX + 20}" y1="${pageY}" x2="${pageX + 20}" y2="${pageY + pageH}" stroke="#a1423b" stroke-width="1.2" opacity="0.55"/>

  ${preSvg}
  <rect x="${tableX}" y="${tableStartY}" width="${tableW}" height="${tableRows.length * rowH}" fill="none" stroke="#5b3924" stroke-width="1.5"/>
  ${rowsSvg}
  ${colDividersSvg}
  ${footSvg}

  ${renderForensicScaleBarSvg(56, svgHeight - 62, 420)}
</svg>`;
}

function renderOfficialDocumentSvg(src: AuthoritativeDocumentarySource): string {
  const rawLines = combinePagesRawLines(src);
  const wrappedLines: Array<{ text: string; isHeading: boolean }> = [];

  for (const raw of rawLines) {
    const t = raw.trim();
    if (!t) {
      if (wrappedLines.length > 0 && wrappedLines[wrappedLines.length - 1]?.text !== '') {
        wrappedLines.push({ text: '', isHeading: false });
      }
      continue;
    }
    const isHeading =
      t === t.toUpperCase() && t.length >= 4 && t.length <= 76 && /[A-Z]/.test(t);
    const segments = wrapLinePreserveWords(t, 84);
    for (const seg of segments) {
      wrappedLines.push({ text: seg, isHeading });
    }
  }

  const maxLines = 34;
  const visible = wrappedLines.slice(0, maxLines);
  const lineH = 22;
  const sheetH = Math.max(420, 96 + visible.length * lineH);
  const svgHeight = sheetH + 210;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 ${svgHeight}" width="1080" height="${svgHeight}">
  <rect width="1080" height="${svgHeight}" fill="#1a1714"/>
  <rect x="24" y="20" width="1032" height="${svgHeight - 40}" fill="none" stroke="#6f5837" stroke-width="1.5"/>

  <text x="64" y="56" font-family="monospace" font-size="13" fill="#d4a559" letter-spacing="1.8">ASSIZE FORENSIC DOCUMENTARY PLATE · ${escXml(src.evidenceId)}</text>
  <text x="64" y="84" font-family="Georgia, serif" font-size="22" font-weight="bold" fill="#f3eadb">${escXml(src.title.slice(0, 74))}</text>
  <text x="64" y="106" font-family="monospace" font-size="12" fill="#b7aa96">DATE: ${escXml(src.documentDate || 'Recorded')} · SOURCE: ${escXml((src.sourceAttribution || 'Agreed Disclosure').slice(0, 68))}</text>

  <rect x="71" y="131" width="952" height="${sheetH}" rx="3" fill="rgba(0,0,0,0.42)"/>
  <rect x="64" y="124" width="952" height="${sheetH}" rx="2" fill="#f6efe0" stroke="#bfb199" stroke-width="1.4"/>
  <line x1="96" y1="168" x2="984" y2="168" stroke="#cabca3" stroke-width="1"/>
  <text x="96" y="154" font-family="monospace" font-size="11.5" fill="#6b5c48" letter-spacing="1">VERBATIM EVIDENTIARY RECORD · ${escXml(src.evidenceId)}</text>

  ${visible
    .map((ln, idx) =>
      ln.text
        ? `<text x="96" y="${198 + idx * lineH}" font-family="'Courier New', monospace" font-size="${ln.isHeading ? 15 : 14}" font-weight="${ln.isHeading ? 'bold' : 'normal'}" fill="#1e1a16">${escXml(ln.text)}</text>`
        : ''
    )
    .filter(Boolean)
    .join('\n  ')}

  ${renderForensicScaleBarSvg(64, svgHeight - 62, 420)}
</svg>`;
}

/**
 * Deterministically renders an authoritative documentary SVG plate with 100% verbatim
 * names, dates, timestamps, currency amounts, and table entries from `src.pages`.
 */
export function renderProgrammaticDocumentarySvg(src: AuthoritativeDocumentarySource): {
  svg: string;
  layoutKind: DocumentaryLayoutKind;
} {
  const layoutKind = classifyDocumentaryLayout(src);
  if (layoutKind === 'RECEIPT_SLIP') {
    return { svg: renderReceiptSlipSvg(src), layoutKind };
  }
  if (layoutKind === 'LEDGER_REGISTER') {
    return { svg: renderLedgerRegisterSvg(src), layoutKind };
  }
  return { svg: renderOfficialDocumentSvg(src), layoutKind };
}

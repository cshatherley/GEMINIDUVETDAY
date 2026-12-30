/**
 * THE RECORD STANDS — Bespoke Inline SVG Art & Icons (Review Item 16)
 *
 * - High Court of Assize of New Albion heraldic crest
 * - Cracking wax seal SVG for unsealing the post-trial record
 * - Letterpress ink-stamped verdict seal (GUILTY / NOT GUILTY)
 * - Portrait silhouette fallback data URI (never shows a broken image icon)
 * - Cohesive drawn SVG icon set for courtroom & navigation chrome
 */

export const PORTRAIT_SILHOUETTE_SVG_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" role="img" aria-label="Witness portrait silhouette">
      <defs>
        <radialGradient id="bg" cx="50%" cy="38%" r="68%">
          <stop offset="0%" stop-color="#2a2420"/>
          <stop offset="100%" stop-color="#12100e"/>
        </radialGradient>
      </defs>
      <rect width="240" height="240" fill="url(#bg)"/>
      <circle cx="120" cy="86" r="38" fill="#44392e" stroke="#a68a56" stroke-width="1.5" stroke-opacity="0.45"/>
      <path d="M52 216 C56 164 84 142 120 142 C156 142 184 164 188 216 Z" fill="#3a3027" stroke="#a68a56" stroke-width="1.5" stroke-opacity="0.4"/>
      <rect x="8" y="8" width="224" height="224" rx="6" fill="none" stroke="#c8a86b" stroke-opacity="0.22" stroke-width="1.5"/>
    </svg>`
  );

export function renderAssizeCrestSvg(size = 44): string {
  return `<svg class="assize-crest-svg" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M32 6 L52 14 V31 C52 44 43 53 32 58 C21 53 12 44 12 31 V14 L32 6 Z" fill="rgba(198,162,92,0.12)" stroke="#c8a86b" stroke-width="2"/>
    <path d="M32 10 L48 16.5 V31 C48 41.5 40.5 49 32 53.5 C23.5 49 16 41.5 16 31 V16.5 L32 10 Z" stroke="#c8a86b" stroke-opacity="0.45" stroke-width="1"/>
    <line x1="32" y1="18" x2="32" y2="44" stroke="#e2c78a" stroke-width="2" stroke-linecap="round"/>
    <line x1="20" y1="24" x2="44" y2="24" stroke="#e2c78a" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M20 24 L15.5 34 H24.5 Z" stroke="#e2c78a" stroke-width="1.4" fill="rgba(226,199,138,0.15)"/>
    <path d="M44 24 L39.5 34 H48.5 Z" stroke="#e2c78a" stroke-width="1.4" fill="rgba(226,199,138,0.15)"/>
    <path d="M26 44 H38" stroke="#e2c78a" stroke-width="2" stroke-linecap="round"/>
    <circle cx="32" cy="17" r="2.2" fill="#e2c78a"/>
  </svg>`;
}

export function renderWaxSealSvg(cracking = false): string {
  return `<svg class="assize-wax-seal-svg ${cracking ? 'is-cracking' : ''}" width="64" height="64" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="waxGrad" cx="38%" cy="34%" r="66%">
        <stop offset="0%" stop-color="#c43b48"/>
        <stop offset="68%" stop-color="#8b1e29"/>
        <stop offset="100%" stop-color="#531018"/>
      </radialGradient>
    </defs>
    <path d="M32 4 C37 4 41 7 45 8 C50 9 54 13 56 18 C58 23 60 28 59 33 C58 38 57 44 53 48 C49 52 45 57 39 58 C34 59 29 60 24 58 C19 56 13 54 10 49 C7 44 4 38 5 32 C6 26 6 20 10 15 C14 10 19 6 25 5 C27 4.5 30 4 32 4 Z" fill="url(#waxGrad)" stroke="#3d0b11" stroke-width="1.5"/>
    <circle cx="32" cy="32" r="19" fill="none" stroke="#e5b8b8" stroke-opacity="0.45" stroke-width="1.4" stroke-dasharray="2 2"/>
    <path d="M32 21 V41 M24 26 H40 M24 26 L21 33 H27 Z M40 26 L37 33 H43 Z" stroke="#f4d7b0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    <path class="wax-crack-line" d="M34 9 L30 22 L36 33 L29 44 L33 56" stroke="#18080a" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

export function renderLetterpressVerdictStamp(
  verdict: 'GUILTY' | 'NOT_GUILTY',
  subtitle: string
): string {
  const isGuilty = verdict === 'GUILTY';
  const label = isGuilty ? 'GUILTY' : 'NOT GUILTY';
  return `
    <div class="verdict-letterpress-stamp ${isGuilty ? 'stamp-guilty' : 'stamp-not-guilty'}" data-testid="verdict-letterpress-stamp">
      <div class="verdict-letterpress-inner">
        <div class="verdict-letterpress-kicker">HIGH COURT OF ASSIZE · JUDGMENT ENTERED</div>
        <div class="verdict-letterpress-word">${label}</div>
        <div class="verdict-letterpress-sub">${subtitle}</div>
      </div>
    </div>
  `;
}

export function renderSvgIcon(
  name: 'scales' | 'folder' | 'eye' | 'leads' | 'mic' | 'notes' | 'transcript',
  size = 15
): string {
  const common = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;flex-shrink:0;" aria-hidden="true"`;
  switch (name) {
    case 'scales':
      return `<svg ${common}><line x1="12" y1="3" x2="12" y2="20"/><line x1="5" y1="7" x2="19" y2="7"/><path d="M5 7L2.5 13H7.5L5 7Z"/><path d="M19 7L16.5 13H21.5L19 7Z"/><line x1="8" y1="20" x2="16" y2="20"/></svg>`;
    case 'folder':
      return `<svg ${common}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>`;
    case 'eye':
      return `<svg ${common}><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.8"/></svg>`;
    case 'leads':
      return `<svg ${common}><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>`;
    case 'mic':
      return `<svg ${common}><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><line x1="12" y1="18" x2="12" y2="21"/><line x1="9" y1="21" x2="15" y2="21"/></svg>`;
    case 'notes':
      return `<svg ${common}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="14 3 14 9 20 9"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
    case 'transcript':
      return `<svg ${common}><path d="M4 5h16M4 10h16M4 15h11M4 20h8"/></svg>`;
  }
}

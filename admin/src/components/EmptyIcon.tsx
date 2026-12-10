import React from 'react';

/**
 * Empty-state icons : v7 FRAMELESS artwork (owner 2026-12-10, supersedes
 * v5): no ink outline at all, a deep same-family edge instead; the drawing
 * itself alone on the card, no halo, no shadow, no circle behind it,
 * enlarged to fill the 96 grid. Layered colour from the identity palette.
 * Replaces the nine grey stroke glyphs; same names and props, so no caller
 * changes. `color` is kept for API compatibility (two callers pass a teal);
 * the artwork carries its own palette and no longer reads it.
 */
const GRADIENTS: Record<string, [string, string, string, string]> = {
  coral: ['#FFC9BC', '#FF8A7A', '#FF5A5F', '#D92B3F'],
  mint: ['#C9F7E4', '#5FE3B3', '#22C58F', '#0E8F66'],
  teal: ['#C4F2F5', '#5ED3E0', '#1FB2C4', '#0C7E96'],
  blue: ['#D3E0FF', '#8FADFF', '#5B83F5', '#3B5BD6'],
  sapph: ['#7E97D9', '#4A68B8', '#2E4A94', '#1D3168'],
  amber: ['#FFF3C9', '#FFD66B', '#FFB92E', '#E8890C'],
  gold: ['#FFF6D8', '#FFE29A', '#F5C542', '#D98E04'],
  violet: ['#EBDFFF', '#C4A6FF', '#9B6BF3', '#6A3FD1'],
  pink: ['#FFE3F1', '#FFB3D9', '#FF7EB6', '#E04E8C'],
  ivory: ['#FFF9EE', '#FFEDCF', '#F3D9A8', '#DDBB7E'],
  skin: ['#FFE3C2', '#FFC79B', '#F2A56B', '#D97E45'],
};

function ArtDefs({ prefix }: { prefix: string }) {
  return (
    <defs>
      {Object.entries(GRADIENTS).map(([name, stops]) => (
        <React.Fragment key={name}>
          <linearGradient id={`${prefix}-${name}`} x1="0" y1="0" x2="0.65" y2="1">
            <stop offset="0" stopColor={stops[0]} />
            <stop offset=".38" stopColor={stops[1]} />
            <stop offset=".74" stopColor={stops[2]} />
            <stop offset="1" stopColor={stops[3]} />
          </linearGradient>
          <radialGradient id={`${prefix}-${name}r`} cx=".30" cy=".24" r="1.05">
            <stop offset="0" stopColor={stops[0]} />
            <stop offset=".42" stopColor={stops[1]} />
            <stop offset=".78" stopColor={stops[2]} />
            <stop offset="1" stopColor={stops[3]} />
          </radialGradient>
        </React.Fragment>
      ))}
    </defs>
  );
}

const ART: Record<string, React.ReactNode> = {
  shield: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <path d="M48 8l30 11v24c0 21-13 34-30 41C31 77 18 64 18 43V19z" fill="url(#ei-shield-teal)" stroke="#0C7E96" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <path d="M48 16l22 8v19c0 16-9.5 26-22 32C35.5 69 26 59 26 43V24z" fill="url(#ei-shield-ivory)" opacity=".92"/>
  <path d="M35 47l9 9 18-19" fill="none" stroke="url(#ei-shield-coral)" strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round"/>
  <ellipse cx="33" cy="26" rx="7" ry="3" transform="rotate(-24 33 26)" fill="#fff" opacity=".5"/></g></>),
  document: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <path d="M26 8h30l16 16v56a6 6 0 0 1-6 6H26a6 6 0 0 1-6-6V14a6 6 0 0 1 6-6z" fill="url(#ei-document-ivory)" stroke="#DDBB7E" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <path d="M56 8l16 16H60a4 4 0 0 1-4-4z" fill="url(#ei-document-amber)"/>
  <text x="30" y="52" fontFamily="Georgia,serif" fontStyle="italic" fontWeight="700" fontSize="27" fill="#D92B3F">Rx</text>
  <path d="M30 64h32M30 74h22" stroke="url(#ei-document-teal)" strokeWidth="4.5" strokeLinecap="round"/>
  <ellipse cx="32" cy="20" rx="6" ry="2.6" transform="rotate(-24 32 20)" fill="#fff" opacity=".5"/></g></>),
  wallet: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <rect x="24" y="14" width="48" height="26" rx="5" transform="rotate(-6 48 27)" fill="url(#ei-wallet-gold)" stroke="#D98E04" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <path d="M14 34a8 8 0 0 1 8-8h52a8 8 0 0 1 8 8v34a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8z" fill="url(#ei-wallet-sapph)" stroke="#1D3168" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <path d="M14 44h68v10H14z" fill="url(#ei-wallet-coral)" opacity=".9"/>
  <rect x="58" y="58" width="24" height="14" rx="7" fill="url(#ei-wallet-ivory)" stroke="#DDBB7E" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <circle cx="70" cy="65" r="3.6" fill="url(#ei-wallet-goldr)"/>
  <ellipse cx="30" cy="36" rx="8" ry="3" transform="rotate(-24 30 36)" fill="#fff" opacity=".5"/></g></>),
  banknote: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <rect x="8" y="24" width="80" height="48" rx="9" fill="url(#ei-banknote-mint)" stroke="#0E8F66" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <rect x="15" y="31" width="66" height="34" rx="6" fill="none" stroke="#fff" strokeWidth="2.4" opacity=".65"/>
  <circle cx="48" cy="48" r="14" fill="url(#ei-banknote-ivoryr)" stroke="#DDBB7E" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <path d="M38 48h6l3-7 5 13 3-6h5" fill="none" stroke="url(#ei-banknote-coral)" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round"/>
  <circle cx="20" cy="36" r="3.4" fill="url(#ei-banknote-goldr)"/><circle cx="76" cy="60" r="3.4" fill="url(#ei-banknote-goldr)"/>
  <ellipse cx="28" cy="33" rx="8" ry="3" transform="rotate(-24 28 33)" fill="#fff" opacity=".5"/></g></>),
  sos: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <rect x="22" y="22" width="52" height="52" rx="16" transform="rotate(45 48 48)" fill="url(#ei-sos-coral)" stroke="#D92B3F" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <rect x="31" y="31" width="34" height="34" rx="11" transform="rotate(45 48 48)" fill="url(#ei-sos-amber)" opacity=".85"/>
  <path d="M48 32v22" stroke="#fff" strokeWidth="8" strokeLinecap="round"/>
  <circle cx="48" cy="65" r="4.6" fill="#fff"/>
  <ellipse cx="36" cy="30" rx="6" ry="2.6" transform="rotate(-24 36 30)" fill="#fff" opacity=".5"/></g></>),
  chat: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <path d="M18 14h60a8 8 0 0 1 8 8v34a8 8 0 0 1-8 8H40L20 82V76a8 8 0 0 1-8-8V22a8 8 0 0 1 6-8z" fill="url(#ei-chat-blue)" stroke="#3B5BD6" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <path d="M20 22h56a4 4 0 0 1 4 4v26a4 4 0 0 1-4 4H42L26 70V60a6 6 0 0 1-6-6V26a4 4 0 0 1 0-4z" fill="url(#ei-chat-ivory)" opacity=".94" transform="translate(0,-2)"/>
  <circle cx="34" cy="39" r="4.6" fill="url(#ei-chat-coralr)"/><circle cx="48" cy="39" r="4.6" fill="url(#ei-chat-amberr)"/><circle cx="62" cy="39" r="4.6" fill="url(#ei-chat-mintr)"/>
  <ellipse cx="30" cy="24" rx="7" ry="2.8" transform="rotate(-24 30 24)" fill="#fff" opacity=".5"/></g></>),
  heart: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <path d="M48 84S14 62 14 36C14 21 25 12 36 12c6 0 10 3 12 7 2-4 6-7 12-7 11 0 22 9 22 24 0 26-34 48-34 48z" fill="url(#ei-heart-coral)" stroke="#D92B3F" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <path d="M48 74S24 58 24 39c0-9 6-15 13-15 5 0 9 3 11 7 2-4 6-7 11-7 7 0 13 6 13 15 0 19-24 35-24 35z" fill="url(#ei-heart-pink)" opacity=".75"/>
  <path d="M28 46h12l4-9 7 17 4-8h13" fill="none" stroke="#fff" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round"/>
  <ellipse cx="32" cy="28" rx="7" ry="3.2" transform="rotate(-24 32 28)" fill="#fff" opacity=".5"/></g></>),
  phone: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <path d="M28 10h14l6 20-10 8c4 8 10 14 18 18l8-10 20 6v14a8 8 0 0 1-9 8C46 70 26 50 22 21a8 8 0 0 1 6-11z" fill="url(#ei-phone-teal)" stroke="#0C7E96" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <path d="M31 18h8l4 13-7 6c3 6 8 11 14 14l6-7 13 4v8c0 3-2 5-5 5C42 57 27 42 25 23c0-3 3-5 6-5z" fill="url(#ei-phone-mint)" opacity=".8"/>
  <path d="M64 14a20 20 0 0 1 14 14M64 26a9 9 0 0 1 6 6" fill="none" stroke="url(#ei-phone-coral)" strokeWidth="5" strokeLinecap="round"/>
  <ellipse cx="32" cy="24" rx="5" ry="2.4" transform="rotate(-24 32 24)" fill="#fff" opacity=".5"/></g></>),
  search: (<><g transform="translate(48 48) scale(1.06) translate(-48 -48)">
  <circle cx="42" cy="42" r="30" fill="url(#ei-search-blue)" stroke="#3B5BD6" strokeWidth="1.6" strokeOpacity=".45" strokeLinejoin="round"/>
  <circle cx="42" cy="42" r="21" fill="url(#ei-search-ivoryr)"/>
  <path d="M28 42h8l4-9 6 17 4-8h7" fill="none" stroke="url(#ei-search-coral)" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round"/>
  <path d="M63 63l18 18" stroke="url(#ei-search-coral)" strokeWidth="11" strokeLinecap="round"/>
  <ellipse cx="32" cy="28" rx="7" ry="3" transform="rotate(-24 32 28)" fill="#fff" opacity=".5"/></g></>),
};

export default function EmptyIcon({
  name,
  size = 44,
  color: _color = '#94A3B8',
  className,
}: {
  name: keyof typeof ART | string;
  size?: number;
  color?: string;
  className?: string;
}) {
  const key = ART[name as string] ? (name as string) : 'document';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      className={className}
      aria-hidden="true"
    >
      <ArtDefs prefix={`ei-${key}`} />
      {ART[key]}
    </svg>
  );
}

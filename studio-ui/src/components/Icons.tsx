import type { JSX } from 'preact';
import type { Tone } from '../lib/models';

// The same mark as public/favicon.svg on a 32-unit grid. Tile and ring colors follow the theme through app.css.
export function FlagshipIcon({ size = 32 }: { size?: 24 | 32 }): JSX.Element {
  return (
    <svg class="flagship" width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false">
      <path class="flagship-tile" d="M16 0C27 0 32 5 32 16S27 32 16 32 0 27 0 16 5 0 16 0Z" />
      <circle class="flagship-ring" cx="16" cy="16" r="7.75" stroke-width="3.5" />
      <path stroke="#1A56DB" stroke-width="3.5" stroke-linecap="round" d="M16 8.25A7.75 7.75 0 0 1 23.75 16" />
    </svg>
  );
}

export type LabId = 'gemini' | 'claude' | 'codex';

// Plain geometric shapes on a 16-unit grid, not the labs' logos. The text beside a mark names the lab.
const LAB_PATHS: Record<LabId, readonly string[]> = {
  gemini: ['M8 1.75 9.8 6.2 14.25 8 9.8 9.8 8 14.25 6.2 9.8 1.75 8 6.2 6.2 Z'],
  claude: ['M8 2v12', 'M2 8h12', 'M3.75 3.75l8.5 8.5', 'M12.25 3.75l-8.5 8.5'],
  codex: ['M8 1.75 13.4 4.88v6.24L8 14.25l-5.4-3.13V4.88Z', 'M8 8h.01'],
};

export function LabMark({ lab, size = 16 }: { lab: LabId; size?: number }): JSX.Element {
  return (
    <svg
      class="lab-mark" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"
    >
      {LAB_PATHS[lab].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

// 24×24 outlines, one or more path strings each.
const PATHS = {
  board: ['M4 4h6v9H4z', 'M14 4h6v5h-6z', 'M14 13h6v7h-6z', 'M4 17h6v3H4z'],
  engine: ['M13 2.5 4 14h7l-1 7.5L20 10h-7z'],
  cycles: ['M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'M4 10h16', 'M8 3v4', 'M16 3v4'],
  queue: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'],
  whitepaper: ['M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M14 3v5h5', 'M9.5 13h6', 'M9.5 17h6'],
  kaizen: ['M4 4v16h16', 'M8 15l4-5 3 3 5-6'],
  setup: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M12 3v3', 'M12 18v3', 'M3 12h3', 'M18 12h3', 'M5.6 5.6l2.2 2.2', 'M16.2 16.2l2.2 2.2', 'M5.6 18.4l2.2-2.2', 'M16.2 7.8l2.2-2.2'],
  guide: ['M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z', 'M12 6.5v13'],
  wraps: ['M4 13l2.5-8h11L20 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z', 'M4 13h4.5l1.5 2.5h4l1.5-2.5H20'],
  ghost: ['M5 21V11a7 7 0 0 1 14 0v10l-2.4-2-2.3 2-2.3-2-2.3 2-2.3-2z', 'M9.5 11h.01', 'M14.5 11h.01'],
  sliders: ['M4 7h9', 'M17 7h3', 'M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M4 17h3', 'M11 17h9', 'M9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
  sun: ['M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M12 2.5v2', 'M12 19.5v2', 'M2.5 12h2', 'M19.5 12h2', 'M5.3 5.3l1.4 1.4', 'M17.3 17.3l1.4 1.4', 'M5.3 18.7l1.4-1.4', 'M17.3 6.7l1.4-1.4'],
  moon: ['M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  'panel-left': ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M9.5 4v16'],
  'panel-right': ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M14.5 4v16'],
  help: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M9.5 9.5a2.5 2.5 0 0 1 5 .5c0 1.7-2.5 2-2.5 3.7', 'M12 17h.01'],
  play: ['M7 4.5v15l12-7.5z'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  alert: ['M12 4 2.5 20h19z', 'M12 10v4.5', 'M12 17.3h.01'],
  shield: ['M12 21c4.5-2 7.5-5 7.5-9.5V6L12 3 4.5 6v5.5C4.5 16 7.5 19 12 21z', 'M9 11.8l2.2 2.2 4-4.2'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
} satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof PATHS;

export interface IconProps {
  name: IconName;
  size?: number;
  // Wraps the icon in a soft tinted tile of this tone.
  tile?: Tone;
  tileSize?: 32 | 40;
}

// Always decorative: the control or text around an icon carries the accessible name.
export function Icon({ name, size = 18, tile, tileSize = 32 }: IconProps): JSX.Element {
  const svg = (
    <svg
      class="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"
    >
      {PATHS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
  return tile ? <span class={`icon-tile ${tile}${tileSize === 40 ? ' lg' : ''}`} aria-hidden="true">{svg}</span> : svg;
}

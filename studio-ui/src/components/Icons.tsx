import type { JSX } from 'preact';
import type { Tone } from '../lib/models';

// The Mission Orbit: three folded ribbons (Architect, Builder, Reviewer) around the human Final GO core.
// The same mark as public/favicon.svg. The Reviewer's silver follows the theme through the .flagship-s* rules in app.css.
const ORBIT_OUTER = 'M 7.8,34.4 C 15.6,12.2 35.8,2.4 55.8,4.0 C 73.6,5.4 84.4,20.8 81.8,38.4 C 81.0,44.2 77.6,47.0 75.0,45.6 C 72.8,44.4 72.4,40.0 70.8,35.4 C 66.2,22.0 52.6,15.8 37.4,18.2 C 24.4,20.3 15.2,27.0 10.0,35.2 C 8.8,37.0 7.1,36.2 7.8,34.4 Z';
const ORBIT_FOLD = 'M 8.8,34.8 C 16.5,20.5 34.0,15.0 51.5,17.8 C 58.6,19.0 64.0,22.4 66.8,26.8 C 60.5,24.8 53.2,24.6 45.2,25.8 C 32.2,27.6 20.6,30.2 10.8,35.8 C 9.4,36.6 8.2,35.8 8.8,34.8 Z';

// `idPrefix` keeps gradient ids unique: two marks of one size on the same page each need their own.
export function FlagshipIcon({ size = 32, idPrefix }: { size?: 24 | 32; idPrefix?: string }): JSX.Element {
  const p = idPrefix ?? `ms-${size}`;
  return (
    <svg class="flagship" width={size} height={size} viewBox="0 0 100 100" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`${p}-core`} cx="40%" cy="34%" r="68%">
          <stop offset="0%" stop-color="#6EE7B7" />
          <stop offset="46%" stop-color="#10B981" />
          <stop offset="100%" stop-color="#059669" />
        </radialGradient>
        <linearGradient id={`${p}-blue`} gradientUnits="userSpaceOnUse" x1="10" y1="30" x2="80" y2="26">
          <stop offset="0%" stop-color="#3B82F6" />
          <stop offset="44%" stop-color="#60A5FA" />
          <stop offset="100%" stop-color="#2563EB" />
        </linearGradient>
        <linearGradient id={`${p}-blue-f`} gradientUnits="userSpaceOnUse" x1="10" y1="34" x2="64" y2="24">
          <stop offset="0%" stop-color="#1D4ED8" />
          <stop offset="55%" stop-color="#2563EB" />
          <stop offset="100%" stop-color="#1E40AF" />
        </linearGradient>
        <linearGradient id={`${p}-coral`} gradientUnits="userSpaceOnUse" x1="10" y1="30" x2="80" y2="26">
          <stop offset="0%" stop-color="#C2583A" />
          <stop offset="46%" stop-color="#F2A082" />
          <stop offset="100%" stop-color="#D97757" />
        </linearGradient>
        <linearGradient id={`${p}-coral-f`} gradientUnits="userSpaceOnUse" x1="10" y1="34" x2="64" y2="24">
          <stop offset="0%" stop-color="#9A3412" />
          <stop offset="55%" stop-color="#B84F32" />
          <stop offset="100%" stop-color="#7C2D12" />
        </linearGradient>
        <linearGradient id={`${p}-silver`} gradientUnits="userSpaceOnUse" x1="10" y1="30" x2="80" y2="26">
          <stop offset="0%" class="flagship-s3" />
          <stop offset="46%" class="flagship-s1" />
          <stop offset="100%" class="flagship-s2" />
        </linearGradient>
        <linearGradient id={`${p}-silver-f`} gradientUnits="userSpaceOnUse" x1="10" y1="34" x2="64" y2="24">
          <stop offset="0%" class="flagship-sf2" />
          <stop offset="55%" class="flagship-sf1" />
          <stop offset="100%" class="flagship-sf2" />
        </linearGradient>
      </defs>
      <g transform="rotate(0 50 50)">
        <path d={ORBIT_FOLD} fill={`url(#${p}-blue-f)`} />
        <path d={ORBIT_OUTER} fill={`url(#${p}-blue)`} />
      </g>
      <g transform="rotate(120 50 50)">
        <path d={ORBIT_FOLD} fill={`url(#${p}-coral-f)`} />
        <path d={ORBIT_OUTER} fill={`url(#${p}-coral)`} />
      </g>
      <g transform="rotate(240 50 50)">
        <path d={ORBIT_FOLD} fill={`url(#${p}-silver-f)`} />
        <path d={ORBIT_OUTER} fill={`url(#${p}-silver)`} />
      </g>
      <circle cx="50" cy="50" r="16.2" fill={`url(#${p}-core)`} />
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

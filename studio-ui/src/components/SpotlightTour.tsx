import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon, type IconName } from './Icons';

const TOUR_KEY = 'p000-tour-done';

interface TourStep {
  icon: IconName;
  title: string;
  body: string;
  // Tried in order. The card is centered when none of them is on screen.
  targets: string[];
}

const STEPS: readonly TourStep[] = [
  {
    icon: 'board',
    title: 'Your calm Mission Board',
    body: 'Present shows what is waiting on you now, Future shows what is planned next, and Past shows what already shipped.',
    targets: ['.tab[data-tab="board"]'],
  },
  {
    icon: 'engine',
    title: 'The 10-node Live Engine and PR playback',
    body: 'Watch real work move through the 10 stations, or replay a finished pull request step by step. Anything that was not recorded says so.',
    targets: ['.tab[data-tab="engine"]'],
  },
  {
    icon: 'wraps',
    title: 'Since You Were Away',
    body: 'One wrap covers every project: what passed, what was fixed on a second try, and what needs you. Mark it as seen once activity has settled.',
    targets: ['[data-tour="wraps"]', '#hubbtn', '.tab[data-tab="board"]'],
  },
  {
    icon: 'ghost',
    title: '000 / GHOSTS and the Model Picker',
    body: 'Ghosts are fixed bugs kept on file, so you can replay them on demand and see whether a test still reacts. The Model Picker saves which Builder each project uses.',
    targets: ['[data-tour="ghosts"]', '[data-tour="models"]', '.tab[data-tab="setup"]'],
  },
  {
    icon: 'kaizen',
    title: 'Weekly Kaizen',
    body: 'See which AI pairings are performing best over time, spot slow slides in first-try approvals early, and check project upkeep — advisory only, never blocks a run.',
    targets: ['.tab[data-tab="kaizen"]'],
  },
];

export function isTourDone(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) === 'true';
  } catch {
    return false;
  }
}

function markTourDone(): void {
  try {
    localStorage.setItem(TOUR_KEY, 'true');
  } catch {
    // Storage is blocked: the tour simply stays available.
  }
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const RING_GAP = 6;
const CARD_WIDTH = 360;
const EDGE = 16;

function findTarget(targets: string[]): Box | null {
  for (const selector of targets) {
    const el = document.querySelector(selector);
    if (!el) continue;
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    const onScreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    if (onScreen) return { top: r.top - RING_GAP, left: r.left - RING_GAP, width: r.width + 2 * RING_GAP, height: r.height + 2 * RING_GAP };
  }
  return null;
}

// Beside the target when there is room, otherwise centered by app.css.
function cardPosition(box: Box | null, cardHeight: number): { top: string; left: string } | undefined {
  if (!box) return undefined;
  const left = box.left + box.width + EDGE;
  if (left + CARD_WIDTH + EDGE > innerWidth) return undefined;
  return { left: `${left}px`, top: `${Math.max(EDGE, Math.min(box.top, innerHeight - cardHeight - EDGE))}px` };
}

export interface SpotlightTourProps {
  // Only ever set from an explicit user action. Never open the tour on first load: it would cover the page.
  open: boolean;
  onClose: () => void;
}

export function SpotlightTour({ open, onClose }: SpotlightTourProps): JSX.Element | null {
  return open ? <TourDialog onClose={onClose} /> : null;
}

// A native modal dialog supplies the focus trap, the inert page behind it, Escape, and focus return on close.
function TourDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  useLayoutEffect(() => {
    const place = () => {
      setBox(findTarget(step.targets));
      setCardHeight(card.current?.offsetHeight ?? 0);
    };
    place();
    addEventListener('resize', place);
    return () => removeEventListener('resize', place);
  }, [step]);

  // Moving focus to the heading announces each step, and keeps focus when Back disappears on the first one.
  useEffect(() => heading.current?.focus(), [index]);

  const finish = () => dialog.current?.close();
  const move = (by: number) => setIndex((i) => Math.max(0, Math.min(STEPS.length - 1, i + by)));

  return (
    <dialog
      ref={dialog}
      class="tour"
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
      // Escape, Skip tour and Done all end here.
      onClose={() => {
        markTourDone();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') move(1);
        else if (e.key === 'ArrowLeft') move(-1);
      }}
    >
      {box
        ? <div class="tour-ring" aria-hidden="true" style={{ top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` }} />
        : <div class="tour-shade" aria-hidden="true" />}
      <div ref={card} class={`tour-card${cardPosition(box, cardHeight) ? '' : ' centered'}`} style={cardPosition(box, cardHeight) ?? { top: '', left: '' }}>
        <div class="tour-head">
          <Icon name={step.icon} tile="info" tileSize={40} />
          <span class="meta num">Step {index + 1} of {STEPS.length}</span>
        </div>
        <h2 id="tour-title" ref={heading} tabIndex={-1}>{step.title}</h2>
        <p id="tour-body">{step.body}</p>
        <div class="tour-actions">
          {!last && <button type="button" class="btn quiet" onClick={finish}>Skip tour</button>}
          <span class="spacer" />
          {index > 0 && <button type="button" class="btn" onClick={() => move(-1)}>Back</button>}
          <button type="button" class="btn primary" onClick={() => (last ? finish() : move(1))}>{last ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </dialog>
  );
}

// The built-in guide. It needs no project, so it also works on a fresh install.
import type { JSX } from 'preact';
import { Icon, type IconName } from '../components/Icons';

interface GuideCard {
  id: string;
  icon: IconName;
  title: string;
  points: readonly string[];
}

const CARDS: readonly GuideCard[] = [
  {
    id: 'studio', icon: 'board', title: 'Mission Studio v3.0',
    points: [
      'Your cockpit for every Project 000 project on this computer. It runs locally and is not reachable from the internet.',
      'The Mission Board has three parts: Present is waiting on you, Future is planned, and Past is finished.',
      'Dismiss moves a card to Past, and Restore brings it back. Studio saves that choice on this computer. It never touches Git or GitHub.',
    ],
  },
  {
    id: 'spine', icon: 'engine', title: 'The 10-Node Spine',
    points: [
      'Every change passes the same ten stations, from the Architect’s first look to your merge decision and the lessons kept afterwards.',
      'Live Engine shows a run as it happens, or replays a finished one. Click a station to see what it does and what it does not do.',
      'Anything that was never recorded says “Not recorded”. Studio does not guess.',
    ],
  },
  {
    id: 'crew', icon: 'shield', title: 'Your 3-LLM Crew',
    points: [
      'The Architect plans, the Builder writes the code, and a Reviewer from a competing lab checks it.',
      'Each run gets at most two rounds by default. If the second does not pass, it stops and waits for you.',
      'You alone decide what merges.',
    ],
  },
  {
    id: 'wraps', icon: 'wraps', title: 'Wraps',
    points: [
      '“Since You Were Away” sums up every project since your last visit. “Last 24h” covers the past day.',
      'Mark as Seen starts a fresh wrap. It waits a minute after new activity, so nothing slips past you.',
    ],
  },
  {
    id: 'ghosts', icon: 'ghost', title: '000 / GHOSTS',
    points: [
      'Ghosts are fixed bugs kept on file. Replaying one brings the bug back in a throwaway copy to see whether a test reacts.',
      'Replays run from the terminal, only when you ask. Studio lists the ghosts under Health.',
    ],
  },
  {
    id: 'views', icon: 'eye', title: 'Views and Keyboard',
    points: [
      'Founder View is plain English. Developer View adds branches, raw logs and the Control Room, the one place that runs commands: runs, plan checks, sync and updates.',
      'Tab moves between controls, and Enter or Space presses them.',
      'In the tour, the left and right arrows change steps and Escape closes it.',
    ],
  },
  {
    id: 'cycles', icon: 'cycles', title: 'Cycles and Health',
    points: [
      'Cycles & Weeks opens under Future on the Mission Board. A cycle is four weeks under one North Star, and nothing is stored until you press Save.',
      'If the same cycle was saved in another tab first, Studio keeps your edits and asks what to do.',
      'Health combines Weekly Kaizen, Upkeep, 000 / GHOSTS and Readiness: which model pairs have proven themselves, which mistakes keep coming back, and whether this computer is ready.',
    ],
  },
];

export function GuideView({ onStartTour }: { onStartTour: () => void }): JSX.Element {
  return (
    <>
      <div class="phead">
        <h2>Mission Studio Guide</h2>
        <span class="spacer" />
        <button type="button" id="guide-tour" class="btn primary" onClick={onStartTour}><Icon name="play" size={16} />Take the tour</button>
      </div>
      <p class="lede">What each part of Studio is for, in a few minutes.</p>
      <div class="guide">
        {CARDS.map(({ id, icon, title, points }) => (
          <section key={id} class="card guide-card" aria-labelledby={`guide-${id}`}>
            <div class="phead"><Icon name={icon} tile="info" /><h3 id={`guide-${id}`} class="panel-title">{title}</h3></div>
            <ul>{points.map((point) => <li key={point}>{point}</li>)}</ul>
          </section>
        ))}
      </div>
    </>
  );
}

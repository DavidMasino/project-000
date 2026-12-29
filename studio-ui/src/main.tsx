import { render } from 'preact';
import { useState } from 'preact/hooks';
import { Shell, readSavedTab } from './components/Shell';
import { SpotlightTour } from './components/SpotlightTour';
import './styles/tokens.css';
import './styles/app.css';

// The empty frame. Project data and the cockpit views arrive with App.tsx; until then GET / serves the v2.7 page.
function EmptyStudio() {
  const [tab, setTab] = useState(readSavedTab);
  const [tourOpen, setTourOpen] = useState(false);
  return (
    <>
      <Shell
        projects={[]}
        activeProjectId={null}
        tab={tab}
        onSelectTab={setTab}
        onSelectProject={() => {}}
        onAddProject={() => { throw new Error('Adding projects is not connected in this preview yet.'); }}
        onStartTour={() => setTourOpen(true)}
      >
        <div class="empty">Mission Studio v3.0 preview. No project data is connected yet.</div>
      </Shell>
      <SpotlightTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </>
  );
}

const root = document.getElementById('app');
if (root) render(<EmptyStudio />, root);

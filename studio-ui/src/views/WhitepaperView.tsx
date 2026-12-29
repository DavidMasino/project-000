// Project Whitepaper: WORKBOOK.md as a Word book, built fresh by the local server on every download.
import type { JSX } from 'preact';
import type { ProjectState, Theme } from '../api/types';
import { Icon } from '../components/Icons';

const THEMES: readonly { id: Theme; label: string }[] = [{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }];

export interface WhitepaperViewProps {
  projectId: string;
  project: ProjectState['project'];
}

export function WhitepaperView({ projectId, project }: WhitepaperViewProps): JSX.Element {
  return (
    <>
      <div class="phead"><h2>Project Whitepaper</h2></div>
      <p class="lede">The full story of this project as a Word book you can hand to an investor.</p>

      <section class="panel stack wb" aria-labelledby="wb-title">
        <div class="phead">
          <Icon name="whitepaper" tile={project.hasWorkbook ? 'info' : 'muted'} tileSize={40} />
          <h3 id="wb-title" class="panel-title">{project.name} Whitepaper</h3>
          <span class={`badge ${project.hasWorkbook ? 'ok' : 'warn'}`}>{project.hasWorkbook ? 'WORKBOOK.md found' : 'No WORKBOOK.md yet'}</span>
        </div>
        {project.hasWorkbook ? (
          <>
            <p>Every section of your workbook, in its own order, with its headings, tables and images. Longer workbooks also get a cover and a contents page.</p>
            <div class="controls">
              {THEMES.map(({ id, label }) => (
                <a key={id} class={id === 'light' ? 'btn primary' : 'btn'} href={`/api/projects/${encodeURIComponent(projectId)}/workbook?theme=${id}`} download="">Download {label} (.docx)</a>
              ))}
            </div>
            <p class="meta">Built from the file on disk each time you click. Studio saves no copy.</p>
          </>
        ) : (
          <p>Ask your Architect to write the project workbook. The downloads appear here as soon as the file exists.</p>
        )}
      </section>
    </>
  );
}

import { render } from 'preact';
import './styles/tokens.css';

const root = document.getElementById('app');
if (root) render(<main id="app-shell">Mission Studio v3.0</main>, root);

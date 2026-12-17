import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installArrowKeys } from './a11y';

installArrowKeys();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary area="DollarBars">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Installable app: the service worker caches only this site's own files (see public/sw.js).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      // Private windows and some embedded browsers refuse; the app works the same without it.
    });
  });
}

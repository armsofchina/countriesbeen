import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { initStore } from './state/store';
import { initOffline } from './pwa/offline';
import { bootSync } from './sync/status';
import './fonts.css';
import './styles.css';

// Sync resumes only after the device copy has loaded.
void initStore().then(() => bootSync()).catch((e) => console.error(e));
void initOffline();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GoogleChatProvider } from './google/GoogleChatProvider';
import { ApiProvider } from './api/ApiProvider';
import { DevPersona } from './api/DevPersona';
import './styles/global.css';

const root = createRoot(document.getElementById('root')!);

async function start() {
  if (import.meta.env.VITE_DEMO_BACKEND === 'true') {
    // GitHub Pages demo: the whole platform runs in this browser on simulated data.
    const { installDemoApi } = await import('./demo/browserApi');
    const msg = (s: string) => {
      const el = document.getElementById('demo-boot');
      if (el) el.textContent = s;
    };
    root.render(
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', color: '#bdbdbd', background: '#0e0e0e', fontFamily: 'Inter, system-ui, sans-serif' }}>
        <div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#fff', letterSpacing: 1 }}>ALIENS.</div>
          <div id="demo-boot" role="status" style={{ marginTop: 16, fontSize: 16 }}>Loading the demo…</div>
          <div style={{ marginTop: 8, fontSize: 13 }}>Demo with simulated data, running entirely in your browser.</div>
        </div>
      </div>,
    );
    try {
      await installDemoApi(msg);
    } catch (e) {
      msg(`The demo could not start in this browser: ${(e as Error).message}`);
      return;
    }
  }
  render();
}

function render() {
  root.render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <GoogleChatProvider>
        <ApiProvider>
          <DevPersona />
          <ErrorBoundary>
            <App />
          </ErrorBoundary>
        </ApiProvider>
      </GoogleChatProvider>
    </BrowserRouter>
  </StrictMode>,
);
}

void start();

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GoogleChatProvider } from './google/GoogleChatProvider';
import { ApiProvider } from './api/ApiProvider';
import { DevPersona } from './api/DevPersona';
import './styles/global.css';

createRoot(document.getElementById('root')!).render(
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

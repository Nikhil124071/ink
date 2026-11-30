import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getMe } from './chatApi';

/** OAuth client ID (Web application) from Google Cloud. Not a secret. */
export const GOOGLE_CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.spaces.create',
  'https://www.googleapis.com/auth/chat.messages',
  // Names of colleagues in your Workspace directory (People API).
  'https://www.googleapis.com/auth/directory.readonly',
  // Your own calendar, read-only (Calendar tab).
  'https://www.googleapis.com/auth/calendar.readonly',
].join(' ');

// Bump the version whenever SCOPES changes so everyone signs in once more and grants them.
const STORAGE_KEY = 'aliens.googleChatToken.v2';

type TokenResponse = { access_token?: string; expires_in?: number; error?: string; error_description?: string };
type TokenClient = { requestAccessToken: (o?: { prompt?: string }) => void };
declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (c: {
            client_id: string;
            scope: string;
            callback: (r: TokenResponse) => void;
            error_callback?: (e: { type: string; message?: string }) => void;
          }) => TokenClient;
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

type State = {
  /** True when this build has a Google OAuth client ID. Without it every screen shows sample data. */
  configured: boolean;
  token: string | null;
  me: string | null;
  myEmail: string | null;
  connecting: boolean;
  error: string | null;
  connect: () => void;
  disconnect: () => void;
};

const Ctx = createContext<State | null>(null);

function loadStored(): { token: string; exp: number } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    return v && v.exp > Date.now() + 60_000 ? v : null;
  } catch {
    return null;
  }
}

let gisPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  gisPromise ??= new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisPromise = null;
      reject(new Error('Could not load Google sign-in.'));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

export function GoogleChatProvider({ children }: { children: ReactNode }) {
  const configured = !!GOOGLE_CLIENT_ID;
  const [token, setToken] = useState<string | null>(() => loadStored()?.token ?? null);
  const [me, setMe] = useState<string | null>(null);
  const [myEmail, setMyEmail] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setMe(null);
      setMyEmail(null);
      return;
    }
    getMe(token)
      .then((u) => {
        setMe(u.id);
        setMyEmail(u.email);
      })
      .catch(() => setMe(null));
  }, [token]);

  const connect = useCallback(async () => {
    if (!configured) return;
    setError(null);
    setConnecting(true);
    try {
      await loadGis();
      const client = window.google!.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: SCOPES,
        callback: (r) => {
          setConnecting(false);
          if (r.error || !r.access_token) {
            setError(r.error_description ?? r.error ?? 'Google sign-in failed.');
            return;
          }
          const exp = Date.now() + (r.expires_in ?? 3600) * 1000;
          try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ token: r.access_token, exp }));
          } catch {
            /* storage blocked: keep the token in memory only */
          }
          setToken(r.access_token);
        },
        error_callback: (e) => {
          setConnecting(false);
          setError(e.type === 'popup_closed' ? null : (e.message ?? 'Google sign-in failed.'));
        },
      });
      client.requestAccessToken();
    } catch (e) {
      setConnecting(false);
      setError((e as Error).message);
    }
  }, [configured]);

  const disconnect = useCallback(() => {
    if (token) window.google?.accounts.oauth2.revoke(token);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    setToken(null);
  }, [token]);

  const value = useMemo(
    () => ({ configured, token, me, myEmail, connecting, error, connect, disconnect }),
    [configured, token, me, myEmail, connecting, error, connect, disconnect],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useGoogleChat() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useGoogleChat must be used inside GoogleChatProvider');
  return v;
}

/** Call when the API answers 401: the token expired or was revoked. */
export function isAuthError(e: unknown) {
  return typeof e === 'object' && e !== null && 'status' in e && (e as { status: number }).status === 401;
}

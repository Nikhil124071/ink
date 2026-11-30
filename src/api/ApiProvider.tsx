import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useGoogleChat } from '../google/GoogleChatProvider';
import { setAuthHeaders } from './authHeaders';

/** Who the server says you are (GET /api/me). */
export type Me = {
  id: string;
  artistId: string | null;
  email: string;
  name: string;
  role: string;
  roleLabel: string;
  studios: string[];
  clusters: string[];
  can: Record<string, boolean>;
};

type Status = 'checking' | 'ready' | 'signin' | 'not_registered' | 'unavailable';

type Api = {
  status: Status;
  me: Me | null;
  error: string | null;
  /** True only in local development: test personas instead of Google sign-in. */
  devMode: boolean;
  devUser: string | null;
  setDevUser: (email: string | null) => void;
  call: <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
  refresh: () => void;
};

const Ctx = createContext<Api | null>(null);
const DEV = import.meta.env.DEV || import.meta.env.VITE_ALLOW_DEV_USERS === 'true';
const DEV_KEY = 'aliens.devUser';
// The public demo opens as the Director (sees every screen); local development as a Studio Manager.
const DEFAULT_PERSONA = import.meta.env.VITE_DEMO_BACKEND === 'true' ? 'director@sim.aliens.test' : 'sm@sim.aliens.test';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function ApiProvider({ children }: { children: ReactNode }) {
  const { token } = useGoogleChat();
  const [devUser, setDevUserState] = useState<string | null>(() => {
    if (!DEV) return null;
    try {
      return localStorage.getItem(DEV_KEY) ?? DEFAULT_PERSONA;
    } catch {
      return DEFAULT_PERSONA;
    }
  });
  const [status, setStatus] = useState<Status>('checking');
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    setAuthHeaders((): Record<string, string> => (DEV && devUser ? { 'x-dev-user': devUser } : token ? { authorization: `Bearer ${token}` } : {}));
  }, [devUser, token]);

  const call = useCallback(
    async <T,>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (DEV && devUser) headers['x-dev-user'] = devUser;
      else if (token) headers.authorization = `Bearer ${token}`;
      let res: Response;
      try {
        res = await fetch(`${import.meta.env.BASE_URL}api/${path.replace(/^\//, '')}`, {
          method: init.method ?? 'GET',
          headers,
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
        });
      } catch {
        throw new ApiError(0, 'Cannot reach the server.');
      }
      if (!res.headers.get('content-type')?.includes('json')) throw new ApiError(404, 'No server here.');
      const body = await res.json();
      if (!res.ok) throw new ApiError(res.status, body?.error ?? `Error ${res.status}`);
      return body as T;
    },
    [devUser, token],
  );

  useEffect(() => {
    let cancelled = false;
    setStatus('checking');
    call<Me>('me')
      .then((m) => !cancelled && (setMe(m), setStatus('ready'), setError(null)))
      .catch((e: ApiError) => {
        if (cancelled) return;
        setMe(null);
        setError(e.message);
        setStatus(e.status === 401 ? 'signin' : e.status === 403 ? 'not_registered' : 'unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [call, n]);

  const setDevUser = useCallback((email: string | null) => {
    setDevUserState(email);
    try {
      if (email) localStorage.setItem(DEV_KEY, email);
      else localStorage.removeItem(DEV_KEY);
    } catch {
      /* storage blocked */
    }
  }, []);

  const value = useMemo(
    () => ({ status, me, error, devMode: DEV, devUser, setDevUser, call, refresh: () => setN((x) => x + 1) }),
    [status, me, error, devUser, setDevUser, call],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApi() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApi must be used inside ApiProvider');
  return v;
}

/** Loads `path` when the API is ready; reloads when `deps` change. */
export function useApiData<T>(path: string | null, deps: unknown[] = []) {
  const { status, call } = useApi();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (status !== 'ready' || !path) return;
    let cancelled = false;
    setLoading(true);
    call<T>(path)
      .then((d) => !cancelled && (setData(d), setError(null)))
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, path, call, n, ...deps]);
  return { data, error, loading, reload: () => setN((x) => x + 1), live: status === 'ready' };
}

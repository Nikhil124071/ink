/** Global search across designs, clients, artists, appointments and actions the caller may see. */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApi } from '../api/ApiProvider';
import { AppHeader, Notice, PageTitle, PhoneScreen, ScrollArea, Tag, type Tone } from '../components/ui';

type Result = { kind: string; id: string; title: string; sub: string; link: string | null };
const KIND: Record<string, [string, Tone]> = { design: ['Design', 'blue'], artist: ['Artist', 'green'], appointment: ['Appointment', 'orange'], action: ['Action', 'red'] };

export default function Search() {
  const { status, call } = useApi();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Result[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (status !== 'ready' || q.trim().length < 2) return setRes(null);
    const t = setTimeout(() => {
      call<{ results: Result[] }>(`search?q=${encodeURIComponent(q.trim())}`).then((r) => (setRes(r.results), setErr(null)), (e: Error) => setErr(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [q, status, call]);
  return (
    <PhoneScreen>
      <AppHeader>
        <button type="button" className="chip chip--sm" onClick={() => nav(-1)}>← Back</button>
      </AppHeader>
      <ScrollArea>
        <div className="stack" style={{ gap: 12 }}>
          <PageTitle title="Search" sub="Designs, clients, artists, appointments and actions you can see." />
          {status !== 'ready' && <Notice>Sign in to search.</Notice>}
          <label htmlFor="q" className="sr-only">Search</label>
          <input id="q" className="input" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client name, design ID, artist, action ID…" />
          {err && <Notice>{err}</Notice>}
          <div aria-live="polite" className="stack" style={{ gap: 8 }}>
            {res && res.length === 0 && <div className="muted">Nothing found.</div>}
            {res?.map((r) => {
              const body = (
                <>
                  <div className="row row--between">
                    <span style={{ fontSize: 16, fontWeight: 700 }}>{r.title}</span>
                    <Tag tone={KIND[r.kind]?.[1] ?? 'neutral'}>{KIND[r.kind]?.[0] ?? r.kind}</Tag>
                  </div>
                  <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>{r.sub}</div>
                </>
              );
              return r.link ? (
                <Link key={`${r.kind}${r.id}`} to={r.link} className="card" style={{ display: 'block', padding: '12px 14px' }}>{body}</Link>
              ) : (
                <div key={`${r.kind}${r.id}`} className="card" style={{ padding: '12px 14px' }}>{body}</div>
              );
            })}
          </div>
        </div>
      </ScrollArea>
    </PhoneScreen>
  );
}

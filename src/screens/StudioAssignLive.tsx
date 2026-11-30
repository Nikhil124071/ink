import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { paths } from '../routes';
import { useApi, useApiData } from '../api/ApiProvider';
import { inr, stageLabel, type DesignDto, type Recommendation } from '../api/types';
import { Button, Card, Notice, SampleBadge, Tag } from '../components/ui';
import { createSpace } from '../google/chatApi';
import { useGoogleChat } from '../google/GoogleChatProvider';

/** Studio Manager: assign waiting requests using the allocation engine (server-side). */
export function LiveAssign() {
  const { call } = useApi();
  const { token, myEmail } = useGoogleChat();
  const queue = useApiData<DesignDto[]>('designs?unassigned=1&stage=request_raised&limit=50');
  const [selected, setSelected] = useState<string | null>(null);
  const [recs, setRecs] = useState<Recommendation[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<DesignDto | null>(null);
  const [space, setSpace] = useState<string | null>(null);

  const design = queue.data?.find((d) => d.id === selected) ?? null;
  const top = recs?.find((r) => r.eligible);
  const override = !!pick && !!top && pick !== top.artistId;

  useEffect(() => {
    if (!selected) return;
    setRecs(null);
    setError(null);
    call<{ recommendations: Recommendation[] }>(`designs/${selected}/recommendations`)
      .then((r) => {
        setRecs(r.recommendations);
        setPick(r.recommendations.find((x) => x.eligible)?.artistId ?? null);
      })
      .catch((e: Error) => setError(e.message));
  }, [selected, call]);

  async function assign() {
    if (!design || !pick) return;
    setBusy(true);
    setError(null);
    try {
      const d = await call<DesignDto>(`designs/${design.id}/assign`, { method: 'POST', body: { artistId: pick, reason: override ? reason : undefined } });
      setDone(d);
      queue.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function makeSpace() {
    if (!token || !done) return;
    try {
      // The monitor account (if configured) joins every design space so the server can track the SLA.
      const monitor = import.meta.env.VITE_CHAT_MONITOR_EMAIL as string | undefined;
      const s = await createSpace(token, `${done.studioCode} | ${done.id} | ${done.clientName ?? 'Client'}`, monitor ? [monitor] : [], myEmail);
      await call(`designs/${done.id}/chat`, { method: 'PUT', body: { space: s.name } });
      setSpace(s.name);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (done)
    return (
      <>
        <div className="success-box" style={{ fontSize: 15, lineHeight: 1.5, padding: 14 }}>
          {done.id} assigned to {done.artistName}. Stage: {stageLabel(done.stage)}. Recorded with the reason in the assignment history.
        </div>
        <Link to={paths.design(done.id)} className="btn btn--outline btn--md">Open {done.id}</Link>
        {token && !space && <Button variant="outline" onClick={makeSpace}>Create the Google Chat space</Button>}
        {space && <div className="success-box" style={{ fontSize: 15, padding: 14 }}>Google Chat space created and linked to {done.id}. Replies are now tracked against the 2-working-hour SLA.</div>}
        {error && <Notice>{error}</Notice>}
        <Button
          onClick={() => {
            setDone(null);
            setSelected(null);
            setRecs(null);
            setReason('');
            setSpace(null);
          }}
        >
          Next request
        </Button>
      </>
    );

  if (!selected)
    return (
      <>
        {queue.data?.some((d) => d.dataSource !== 'live') && <SampleBadge>SIMULATED RECORDS · test database</SampleBadge>}
        <div className="muted" style={{ fontSize: 16 }}>
          {queue.loading && !queue.data ? 'Loading requests…' : `${queue.data?.length ?? 0} requests waiting for an artist.`}
        </div>
        {queue.error && <Notice>{queue.error}</Notice>}
        {queue.data?.map((d) => (
          <button key={d.id} type="button" className="option" onClick={() => setSelected(d.id)} style={{ borderRadius: 20, padding: 16 }}>
            <div className="row row--between">
              <Tag tone={d.urgency === 'normal' ? 'blue' : 'orange'}>{d.urgency === 'normal' ? 'New request' : stageLabel(d.urgency)}</Tag>
              <span className="muted" style={{ fontSize: 14 }}>
                {d.valueBand === 'high_value' ? 'HVT' : stageLabel(d.complexity)}
                {d.tattooValue !== undefined && ` · ${inr(d.tattooValue)}`}
              </span>
            </div>
            <div style={{ fontSize: 18, fontWeight: 700, marginTop: 10 }}>{d.clientName} — {d.category}</div>
            <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>
              {d.id} · {d.studioCode} · {stageLabel(d.complexity)}{d.coverUp ? ' · cover-up' : ''}
              {d.designDeadline && ` · due ${new Date(d.designDeadline).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`}
            </div>
          </button>
        ))}
      </>
    );

  return (
    <>
      <Card size="lg" style={{ borderRadius: 20 }}>
        <div className="row row--between">
          <Tag tone="blue">{design?.id}</Tag>
          <button type="button" className="btn btn--ghost" style={{ height: 32, padding: 0 }} onClick={() => setSelected(null)}>Back</button>
        </div>
        <div style={{ fontSize: 20, fontWeight: 700, marginTop: 12 }}>{design?.clientName} — {design?.category}</div>
        <div className="muted" style={{ fontSize: 15, marginTop: 4 }}>
          {design && stageLabel(design.complexity)} · {design?.studioCode}
          {design?.tattooValue !== undefined && ` · ${inr(design.tattooValue)}`}
        </div>
      </Card>
      <div className="muted" style={{ fontSize: 16 }}>Ranked by skill, level, current design load and history. Own studio first.</div>
      {!recs && !error && <div className="muted">Finding artists…</div>}
      {recs?.map((r) => (
        <button
          key={r.artistId}
          type="button"
          className="option"
          aria-pressed={pick === r.artistId}
          disabled={!r.eligible}
          onClick={() => setPick(r.artistId)}
          style={{ background: pick === r.artistId ? '#222' : 'transparent', opacity: r.eligible ? 1 : 0.55 }}
        >
          <div className="row row--between">
            <span style={{ fontSize: 18, fontWeight: 700 }}>
              {r.artistName}
              {r.crossStudio && <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}> · {r.studioCode}</span>}
            </span>
            <span style={{ fontSize: 18, fontWeight: 700, color: r.eligible ? 'var(--green-text)' : 'var(--text-4)' }}>{r.eligible ? `${r.score}%` : 'Not eligible'}</span>
          </div>
          <div className="muted" style={{ fontSize: 14, marginTop: 6 }}>{r.reasons.join(' · ') || '—'}</div>
          {r.warnings.length > 0 && <div style={{ fontSize: 14, marginTop: 4, color: 'var(--orange-text)' }}>{r.warnings.join(' · ')}</div>}
          {r.eligible && <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>Estimated ready in about {Math.max(1, Math.round(r.estimatedReadyHours / 8))} working day(s)</div>}
        </button>
      ))}
      {override && (
        <div className="stack" style={{ gap: 8 }}>
          <label htmlFor="override" style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-2)' }}>Why not the top recommendation? (required)</label>
          <input id="override" value={reason} onChange={(e) => setReason(e.target.value)} style={{ height: 48, borderRadius: 14, border: '1px solid var(--border-strong)', background: 'var(--surface)', color: 'var(--text)', padding: '0 14px', fontSize: 16 }} />
        </div>
      )}
      {error && <Notice>{error}</Notice>}
      <Button onClick={assign} disabled={!pick || busy || (override && !reason.trim())}>
        {busy ? 'Assigning…' : `Assign to ${recs?.find((r) => r.artistId === pick)?.artistName ?? '…'}`}
      </Button>
    </>
  );
}

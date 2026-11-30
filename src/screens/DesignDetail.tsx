import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { paths } from '../routes';
import { useApi, useApiData } from '../api/ApiProvider';
import { inr, stageLabel, type DesignDto } from '../api/types';
import { AppHeader, Button, Card, Chip, Notice, PageTitle, PhoneScreen, SampleBadge, ScrollArea, Tag } from '../components/ui';
import { BackIcon } from '../components/icons';
import { designTag } from './ArtistDesignsLive';

type Version = { version: number; format: string; fileId: string; filename: string; qualityStatus: 'pending' | 'passed' | 'failed'; sharedAt: string | null; decision: string | null; note: string | null };
type Task = { id: number; step: string; due: string; state: string; mandatory: boolean; ownerRole: string };
type Appt = { id: string; artistId: string; station: string | null; date: string; start: string; end: string; state: string; holdUntil: string | null };
type Slot = { artistId: string; artistName: string; date: string; start: string; end: string; station: string | null; score: number; reasons: string[]; warnings?: string[]; tradeoff?: string };
type Detail = DesignDto & { brief: string | null; placement: string | null; briefGaps: string[]; approvedVersion: number | null; stageHistory: { to_stage: string; at: string; reason: string | null }[] };

const dateLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="stack" style={{ gap: 10 }}>
      <h2 className="section-title" style={{ fontSize: 19 }}>{title}</h2>
      {children}
    </section>
  );
}

export default function DesignDetail() {
  const { id = '' } = useParams();
  const { me, call, status } = useApi();
  const design = useApiData<Detail>(`designs/${id}`);
  const versions = useApiData<Version[]>(`designs/${id}/versions`);
  const tasks = useApiData<Task[]>(`designs/${id}/tasks`);
  const appts = useApiData<Appt[]>(`appointments?design=${id}`);
  const checks = useApiData<string[]>('quality-checks');
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [review, setReview] = useState<{ version: number; answers: Record<string, boolean> } | null>(null);
  const [slots, setSlots] = useState<{ recommended: Slot[]; alternatives: Slot[]; rules?: string } | null>(null);
  const [prefer, setPrefer] = useState<'' | 'weekday' | 'weekend' | 'morning' | 'evening'>('');
  const [showMore, setShowMore] = useState(false);
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);

  const d = design.data;
  const reloadAll = () => [design, versions, tasks, appts].forEach((x) => x.reload());
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      reloadAll();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  async function upload(file: File) {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    await act(() => call(`designs/${id}/versions`, { method: 'POST', body: { filename: file.name, mime: file.type, dataBase64: btoa(bin) } }));
  }

  async function openFile(fileId: string) {
    // Files need the sign-in header, so fetch then open as a private blob URL.
    const res = await fetch(`${import.meta.env.BASE_URL}api/files/${fileId}`, { headers: (await import('../api/authHeaders')).authHeaders() });
    if (!res.ok) return setError('Could not open the file.');
    window.open(URL.createObjectURL(await res.blob()), '_blank', 'noopener');
  }

  if (status !== 'ready')
    return (
      <PhoneScreen>
        <AppHeader />
        <ScrollArea>
          <Notice>Design records need the Aliens Intelligence server. This copy of the app has no server.</Notice>
        </ScrollArea>
      </PhoneScreen>
    );

  const canManage = !!me?.can.assign;
  const isArtist = me?.role === 'artist';
  const activeAppt = appts.data?.find((a) => ['reserved', 'pending_confirmation', 'confirmed'].includes(a.state));
  const tag = d ? designTag(d) : null;

  return (
    <PhoneScreen>
      <header className="row" style={{ gap: 10, padding: '18px 16px 14px', borderBottom: '1px solid var(--divider)' }}>
        <Link to={paths.artist} aria-label="Back" className="icon-btn">
          <BackIcon size={22} />
        </Link>
        <div className="grow">
          <div className="ellipsis" style={{ fontSize: 18, fontWeight: 700 }}>{d ? `${d.clientName} — ${d.category}` : 'Design'}</div>
          <div className="muted" style={{ fontSize: 13 }}>{id}{d ? ` · ${d.studioCode} · ${stageLabel(d.complexity)}` : ''}</div>
        </div>
        {tag && <Tag tone={tag.tone}>{tag.label}</Tag>}
      </header>
      <ScrollArea style={{ gap: 20 }}>
        {design.error && <Notice>{design.error}</Notice>}
        {d && (
          <>
            {d.dataSource !== 'live' && <SampleBadge>SIMULATED RECORD · test database</SampleBadge>}
            <PageTitle title={stageLabel(d.stage)} sub={[d.artistName && `Artist: ${d.artistName}`, d.tattooValue !== undefined && `${inr(d.tattooValue)} · paid ${inr(d.advanceReceived ?? 0)}`].filter(Boolean).join(' · ')} />
            {d.brief && (
              <Card>
                <div style={{ fontSize: 15, lineHeight: 1.45 }}>{d.brief}</div>
                {d.briefGaps.length > 0 && <div style={{ fontSize: 13, color: 'var(--orange-text)', marginTop: 8 }}>Brief gaps: {d.briefGaps.join(' ')}</div>}
              </Card>
            )}
            {error && <Notice>{error}</Notice>}

            <Section title="Design versions">
              {versions.data?.length === 0 && <div className="muted">No versions yet.</div>}
              {versions.data?.map((v) => (
                <Card key={v.version} className="stack" style={{ gap: 8 }}>
                  <div className="row row--between">
                    <button type="button" className="btn btn--ghost" style={{ height: 32, padding: 0, color: 'var(--text)' }} onClick={() => openFile(v.fileId)}>
                      Version {v.version} · {v.format.toUpperCase()}
                    </button>
                    <Tag tone={v.decision === 'approved' ? 'green' : v.decision === 'changes_requested' ? 'blue' : v.qualityStatus === 'passed' ? 'green' : v.qualityStatus === 'failed' ? 'red' : 'neutral'}>
                      {v.decision === 'approved' ? 'Client approved' : v.decision === 'changes_requested' ? 'Changes asked' : v.sharedAt ? 'With client' : v.qualityStatus === 'passed' ? 'Review passed' : v.qualityStatus === 'failed' ? 'Review failed' : 'Needs review'}
                    </Tag>
                  </div>
                  {v.note && <div className="muted" style={{ fontSize: 14 }}>{v.note}</div>}
                  {v.qualityStatus !== 'passed' && me?.can.approve && !isArtist && (
                    <Button variant="outline" size="md" onClick={() => setReview({ version: v.version, answers: Object.fromEntries((checks.data ?? []).map((c) => [c, true])) })}>Quality review</Button>
                  )}
                  {v.qualityStatus === 'passed' && !v.sharedAt && (
                    <Button size="md" disabled={busy} onClick={() => act(async () => setLink((await call<{ link: string }>(`designs/${id}/share`, { method: 'POST', body: { version: v.version } })).link))}>
                      Share with the client
                    </Button>
                  )}
                </Card>
              ))}
              {link && (
                <div className="success-box" style={{ fontSize: 14, wordBreak: 'break-all' }}>
                  Client link (single use, 7 days): {link}{' '}
                  <button type="button" className="chip chip--sm" onClick={() => navigator.clipboard?.writeText(link)}>Copy</button>
                </div>
              )}
              {!['tattoo_completed', 'aftercare', 'closed', 'cancelled'].includes(d.stage) && (
                <label className="btn btn--outline btn--md" style={{ cursor: 'pointer' }}>
                  Upload a design (image or PDF)
                  <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                </label>
              )}
            </Section>

            {review && (
              <Section title={`Quality review · version ${review.version}`}>
                <div className="chip-row">
                  {(checks.data ?? []).map((c) => (
                    <Chip key={c} small selected={review.answers[c]} onClick={() => setReview({ ...review, answers: { ...review.answers, [c]: !review.answers[c] } })}>
                      {review.answers[c] ? '✓ ' : '✗ '}{c}
                    </Chip>
                  ))}
                </div>
                <Button
                  disabled={busy}
                  onClick={() => act(async () => {
                    await call(`designs/${id}/quality`, { method: 'POST', body: { version: review.version, checks: review.answers } });
                    setReview(null);
                  })}
                >
                  Save review ({Object.values(review.answers).filter((x) => !x).length} not met)
                </Button>
              </Section>
            )}

            {canManage && ['approved', 'appointment_confirmed', 'first_draft_shared', 'client_feedback', 'revision', 'in_progress', 'artist_assigned', 'briefing'].includes(d.stage) && (
              <Section title="Tattoo appointment">
                {appts.data?.filter((a) => a.state !== 'expired').map((a) => (
                  <Card key={a.id} className="stack" style={{ gap: 8 }}>
                    <div className="row row--between">
                      <span style={{ fontWeight: 600 }}>{dateLabel(a.date)} · {a.start}–{a.end}{a.station ? ` · ${a.station}` : ''}</span>
                      <Tag tone={a.state === 'confirmed' ? 'green' : a.state === 'cancelled' || a.state === 'rescheduled' ? 'neutral' : 'orange'}>{stageLabel(a.state)}</Tag>
                    </div>
                    {a.state === 'reserved' && <Button size="md" variant="outline" onClick={() => act(() => call(`appointments/${a.id}/request-confirmation`, { method: 'POST' }))}>Ask the client to confirm</Button>}
                    {a.state === 'pending_confirmation' && (
                      <>
                        <input placeholder="Client's confirmation (their reply or payment note)" value={evidence} onChange={(e) => setEvidence(e.target.value)} style={{ height: 44, borderRadius: 12, border: '1px solid var(--border-strong)', background: 'var(--surface)', color: 'var(--text)', padding: '0 12px' }} />
                        <Button size="md" disabled={!evidence.trim() || busy} onClick={() => act(() => call(`appointments/${a.id}/confirm`, { method: 'POST', body: { evidence } }))}>Confirm appointment</Button>
                      </>
                    )}
                    {a.state === 'confirmed' && <Button size="md" onClick={() => act(() => call(`appointments/${a.id}/complete`, { method: 'POST' }))}>Mark tattoo completed</Button>}
                  </Card>
                ))}
                {!activeAppt && (
                  <>
                    <div className="chip-row" role="group" aria-label="Client prefers">
                      {(['weekday', 'weekend', 'morning', 'evening'] as const).map((k) => (
                        <button key={k} type="button" className="chip chip--sm" aria-pressed={prefer === k} onClick={() => setPrefer(prefer === k ? '' : k)}>{k[0].toUpperCase() + k.slice(1)}</button>
                      ))}
                    </div>
                    <Button variant="outline" size="md" onClick={() => act(async () => setSlots(await call(`designs/${id}/slots${prefer ? `?prefer=${prefer}` : ''}`)))}>Find the best dates</Button>
                    {slots?.rules && <div className="fine-print">{slots.rules}</div>}
                    {[...(slots?.recommended ?? []), ...(showMore ? slots?.alternatives ?? [] : [])].map((s) => (
                      <button
                        key={`${s.artistId}${s.date}${s.start}`}
                        type="button"
                        className="option"
                        onClick={() => act(() => call('appointments', { method: 'POST', body: { designId: id, artistId: s.artistId, station: s.station ?? undefined, date: s.date, start: s.start, end: s.end, idempotencyKey: `${id}-${s.date}-${s.start}-${s.artistId}` } }))}
                      >
                        <div className="row row--between">
                          <span style={{ fontWeight: 700 }}>{dateLabel(s.date)} · {s.start}–{s.end}</span>
                          <span style={{ color: 'var(--green-text)', fontWeight: 700 }}>Hold</span>
                        </div>
                        <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{s.artistName} · {s.reasons.join(' · ')}</div>
                        {s.tradeoff && <div style={{ fontSize: 13, marginTop: 4 }}>Compared with the top choice: {s.tradeoff}</div>}
                        {(s.warnings?.length ?? 0) > 0 && <div style={{ fontSize: 13, marginTop: 4, color: 'var(--warn-text)' }}>{s.warnings!.join(' · ')}</div>}
                      </button>
                    ))}
                    {slots && slots.alternatives.length > 0 && (
                      <button type="button" className="chip chip--sm" onClick={() => setShowMore(!showMore)}>{showMore ? 'Fewer options' : `${slots.alternatives.length} more options`}</button>
                    )}
                  </>
                )}
              </Section>
            )}

            {(tasks.data?.length ?? 0) > 0 && (
              <Section title="Plan to the tattoo date">
                {tasks.data!.filter((t) => t.state !== 'cancelled').map((t) => (
                  <div key={t.id} className="row" style={{ fontSize: 15 }}>
                    <span style={{ width: 92 }} className="muted">{dateLabel(t.due)}</span>
                    <span className="grow">{t.step}{t.mandatory ? ' (required)' : ''}</span>
                    <Tag tone={t.state === 'done' ? 'green' : t.due < new Date().toISOString().slice(0, 10) ? 'red' : 'neutral'}>{t.state === 'done' ? 'Done' : stageLabel(t.ownerRole)}</Tag>
                  </div>
                ))}
              </Section>
            )}

            <Section title="History">
              {d.stageHistory.map((h, i) => (
                <div key={i} className="row" style={{ fontSize: 14 }}>
                  <span className="muted" style={{ width: 110 }}>{new Date(h.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                  <span className="grow">{stageLabel(h.to_stage)}{h.reason ? ` · ${h.reason}` : ''}</span>
                </div>
              ))}
            </Section>
          </>
        )}
      </ScrollArea>
    </PhoneScreen>
  );
}

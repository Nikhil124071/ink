import { useState } from 'react';
import { Link } from 'react-router-dom';
import { paths } from '../routes';
import { useApi, useApiData } from '../api/ApiProvider';
import { stageLabel, type DesignDto } from '../api/types';
import { Button, Card, Notice, PageTitle, SampleBadge, Tag, type Tone } from '../components/ui';
import { ActionQueue } from '../components/ActionQueue';

const NEXT: Record<string, string[]> = {
  artist_assigned: ['briefing', 'in_progress'],
  briefing: ['in_progress'],
  in_progress: ['first_draft_shared'],
  revision: ['first_draft_shared'],
  first_draft_shared: ['client_feedback', 'revision', 'approved'],
  client_feedback: ['revision', 'approved'],
};

const isToday = (iso: string | null) => !!iso && new Date(iso).toDateString() === new Date().toDateString();

/** Status chip: text and colour say the same thing (never colour alone). */
export function designTag(d: DesignDto): { label: string; tone: Tone } {
  if (d.sla.status === 'breached') return { label: 'Reply now', tone: 'red' };
  if (d.overdue) return { label: 'Overdue', tone: 'red' };
  if (isToday(d.designDeadline)) return { label: `Due ${new Date(d.designDeadline!).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`, tone: 'orange' };
  if (d.sla.status === 'warning') return { label: 'Reply soon', tone: 'orange' };
  if (['revision', 'client_feedback'].includes(d.stage)) return { label: 'Changes asked', tone: 'blue' };
  if (['approved', 'appointment_confirmed'].includes(d.stage)) return { label: 'Approved', tone: 'green' };
  return { label: stageLabel(d.stage), tone: 'neutral' };
}

const rank = (d: DesignDto) => (d.sla.status === 'breached' ? 0 : d.overdue ? 1 : isToday(d.designDeadline) ? 2 : d.sla.status === 'warning' ? 3 : 4);

/** The caller's designs: an artist's own; a manager's studio. */
export function useMyDesigns() {
  const { me } = useApi();
  return useApiData<DesignDto[]>(me ? (me.role === 'artist' ? 'designs?mine=1&limit=200' : 'designs?limit=200') : null, [me?.email]);
}

export function liveCounts(list: DesignDto[] | null) {
  if (!list) return null;
  const open = list.filter((d) => !['closed', 'cancelled', 'tattoo_completed', 'aftercare'].includes(d.stage));
  return { dueToday: open.filter((d) => isToday(d.designDeadline) || d.overdue).length, total: open.length, simulated: list.some((d) => d.dataSource !== 'live') };
}

export function LiveDesignsTab() {
  const { me, call } = useApi();
  const designs = useMyDesigns();
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = [...(designs.data ?? [])].sort((a, b) => rank(a) - rank(b));

  async function move(id: string, stage: string) {
    setError(null);
    try {
      await call(`designs/${id}`, { method: 'PATCH', body: { stage } });
      designs.reload();
      setOpen(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <PageTitle title={me?.role === 'artist' ? 'My designs' : 'Studio designs'} />
      {list.some((d) => d.dataSource !== 'live') && <SampleBadge>SIMULATED RECORDS · test database</SampleBadge>}
      <div className="muted" style={{ fontSize: 16 }}>
        {designs.loading && !designs.data ? 'Loading…' : `${list.length} designs · most urgent first. Tap one to update it.`}
      </div>
      {(designs.error || error) && <Notice>{designs.error ?? error}</Notice>}
      {designs.data && list.length === 0 && <div className="muted">Nothing assigned to you right now.</div>}
      {list.map((d) => {
        const tag = designTag(d);
        const next = NEXT[d.stage] ?? [];
        return (
          <Card key={d.id} className="stack" style={{ gap: 10 }}>
            <button
              type="button"
              onClick={() => setOpen(open === d.id ? null : d.id)}
              aria-expanded={open === d.id}
              className="row row--between"
              style={{ background: 'none', border: 'none', color: 'inherit', padding: 0, textAlign: 'left', gap: 10, width: '100%' }}
            >
              <div>
                <div style={{ fontSize: 18, fontWeight: 600 }}>{d.clientName} — {d.category}</div>
                <div className="muted" style={{ fontSize: 15, marginTop: 3 }}>
                  {d.id} · {stageLabel(d.complexity)}{me?.role !== 'artist' && d.artistName ? ` · ${d.artistName}` : ''}
                </div>
              </div>
              <Tag tone={tag.tone}>{tag.label}</Tag>
            </button>
            {open === d.id && (
              <div className="stack" style={{ gap: 8 }}>
                <div className="muted" style={{ fontSize: 14 }}>Now: {stageLabel(d.stage)}</div>
                {next.length === 0 && <div className="muted" style={{ fontSize: 14 }}>No update available from this stage here.</div>}
                {next.map((s) => (
                  <Button key={s} variant="outline" size="md" onClick={() => move(d.id, s)}>Mark as {stageLabel(s).toLowerCase()}</Button>
                ))}
                <Link to={paths.design(d.id)} className="btn btn--primary btn--md">Open design</Link>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

type Appt = { id: string; designId: string; date: string; start: string; end: string; state: string };

/** Today → "What to do next": next tattoo, then the most urgent designs, each one tap away. */
export function LiveNextActions() {
  const { me } = useApi();
  const designs = useMyDesigns();
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const appts = useApiData<Appt[]>(me?.artistId ? `appointments?artist=${me.artistId}&from=${today}` : null, [me?.artistId]);
  const next = appts.data?.find((a) => ['confirmed', 'reserved', 'pending_confirmation'].includes(a.state));
  const urgent = [...(designs.data ?? [])].filter((d) => !['tattoo_completed', 'aftercare', 'closed', 'cancelled'].includes(d.stage)).sort((a, b) => rank(a) - rank(b)).slice(0, 3);
  return (
    <div className="stack" style={{ gap: 12 }}>
      {me?.artistId && (
        <Card size="lg" className="row" style={{ gap: 14 }}>
          <div className="grow">
            <div style={{ fontSize: 18, fontWeight: 700 }}>Next tattoo appointment</div>
            <div className="muted" style={{ fontSize: 15, marginTop: 3 }}>
              {next ? `${new Date(`${next.date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} · ${next.start}–${next.end} · ${next.designId}${next.state !== 'confirmed' ? ' (not yet confirmed)' : ''}` : 'None booked'}
            </div>
          </div>
          {next && <Link to={paths.design(next.designId)} className="chip chip--sm">Open</Link>}
        </Card>
      )}
      <div style={{ fontSize: 18, fontWeight: 700 }}>Needs you</div>
      <ActionQueue limit={3} emptyText="Nobody is waiting on you." />
      <div style={{ fontSize: 18, fontWeight: 700 }}>Designs due</div>
      {urgent.length === 0 && <div className="muted">Nothing urgent. Well done.</div>}
      {urgent.map((d) => {
        const t = designTag(d);
        const nextStep = d.sla.status !== 'ok' ? 'Reply to the client' : d.stage === 'revision' ? 'Make the requested changes' : ['artist_assigned', 'briefing'].includes(d.stage) ? 'Start the design' : d.stage === 'in_progress' ? 'Upload the first draft' : d.stage === 'approved' ? 'Book the tattoo' : 'Check progress';
        return (
          <Card key={d.id} size="lg" className="stack" style={{ gap: 12 }}>
            <div className="row row--between">
              <Tag tone={t.tone} large>{t.label}</Tag>
              <span className="muted" style={{ fontSize: 14 }}>{d.valueBand === 'high_value' ? 'HVT · ' : ''}{stageLabel(d.complexity)}</span>
            </div>
            <div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{d.clientName} — {d.category}</div>
              <div className="muted" style={{ fontSize: 15, marginTop: 4 }}>{d.id} · {stageLabel(d.stage)}</div>
            </div>
            <Link to={paths.design(d.id)} className="btn btn--primary">{nextStep}</Link>
          </Card>
        );
      })}
    </div>
  );
}

type Score = { sample: string | null; designsAssigned: number; designsCompleted: number; activeDesigns: number; onTimeApprovalPct: number | null; firstDraftApprovalPct: number | null; averageRevisions: number | null; complexityWeightedDesignHours: number; replySlaBreaches: number };

/** Me → my scorecard (ratings stay with management). */
export function LiveMeTab() {
  const { me } = useApi();
  const s = useApiData<Score>(me?.artistId ? `artists/${me.artistId}/scorecard` : null, [me?.artistId]);
  if (!me?.artistId)
    return (
      <div className="stack" style={{ gap: 12 }}>
        <PageTitle title="My performance" />
        <div className="muted">Scorecards are for artists. Managers see each artist's scorecard from Live studio.</div>
      </div>
    );
  const x = s.data;
  const v = (n: number | null, suf = '') => (n === null ? '—' : `${n}${suf}`);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <PageTitle title="My performance" sub="Delays caused by clients or leave are not counted against you" />
      {s.error && <Notice>{s.error}</Notice>}
      {x && (
        <>
          {x.sample && <SampleBadge>{x.sample}</SampleBadge>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
            {[
              [v(x.onTimeApprovalPct, '%'), 'Designs on time'],
              [v(x.firstDraftApprovalPct, '%'), 'Approved at first draft'],
              [v(x.averageRevisions), 'Changes per design'],
              [String(x.replySlaBreaches), 'Late replies (2 h)'],
              [String(x.activeDesigns), 'Designs in hand'],
              [String(x.designsCompleted), 'Tattoos completed'],
            ].map(([val, label]) => (
              <div key={label} className="stat" style={{ padding: 16 }}>
                <div className="stat__value" style={{ fontSize: 28 }}>{val}</div>
                <div className="stat__label" style={{ fontSize: 15, marginTop: 4 }}>{label}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

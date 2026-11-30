import { useState } from 'react';
import { useApi, useApiData } from '../api/ApiProvider';
import { stageLabel, type DesignDto } from '../api/types';
import { Button, Card, Notice, PageTitle, SampleBadge, Tag, type Tone } from '../components/ui';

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
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

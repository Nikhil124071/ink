import { useState } from 'react';
import { Link } from 'react-router-dom';
import { paths } from '../../routes';
import { useApi, useApiData } from '../../api/ApiProvider';
import { stageLabel } from '../../api/types';
import { Button, Card, Chip, Notice, SampleBadge, Stat, StatGrid, Tag, toneColor, type Tone } from '../../components/ui';

type ArtistNow = { id: string; name: string; studioCode: string; level: string; now: string; workload: string; freeHoursNext: number; pendingDesignHours: number; weeklyOff: string[]; days: { day: string; state: string; freeHours: number; tattooHours: number }[] };
const NOW: Record<string, [string, Tone]> = {
  available: ['Free', 'green'],
  tattooing: ['On tattoo', 'orange'],
  designing: ['Designing', 'blue'],
  consultation: ['Consultation', 'blue'],
  training: ['Training', 'neutral'],
  on_leave: ['On leave', 'neutral'],
  week_off: ['Week off', 'neutral'],
  off_shift: ['Off shift', 'neutral'],
};
const WORK: Record<string, Tone> = { normal: 'green', approaching: 'orange', overloaded: 'red', intervention: 'red' };

/** Studio Manager → Live studio, from the availability engine. */
export function LiveStudioTab() {
  const a = useApiData<ArtistNow[]>('artists?days=7');
  const list = a.data ?? [];
  const n = (s: string[]) => list.filter((x) => s.includes(x.now)).length;
  return (
    <>
      {list.some((x) => x.id.startsWith('SIM')) && <SampleBadge>SIMULATED artists · bookings and leave from the registry</SampleBadge>}
      {a.error && <Notice>{a.error}</Notice>}
      <StatGrid columns={3}>
        <Stat value={n(['available'])} label="Free now" color="var(--green-text)" />
        <Stat value={n(['tattooing', 'designing', 'consultation'])} label="Busy" color="var(--orange-text)" />
        <Stat value={n(['on_leave', 'week_off', 'off_shift', 'training'])} label="Off / away" color="var(--text-4)" />
      </StatGrid>
      {list.map((x) => {
        const [word, tone] = NOW[x.now] ?? [stageLabel(x.now), 'neutral' as Tone];
        return (
          <Card key={x.id} className="stack" style={{ padding: '12px 14px', gap: 8 }}>
            <div className="row">
              <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'var(--surface-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, flexShrink: 0 }}>{x.name.split(' ').at(-1)?.slice(0, 3)}</div>
              <div className="grow">
                <div style={{ fontSize: 17, fontWeight: 600 }}>{x.name}</div>
                <div className="muted" style={{ fontSize: 14, marginTop: 2 }}>{x.level} · {x.freeHoursNext} h free this week · {x.pendingDesignHours} h of designs</div>
              </div>
              <Tag tone={tone}>{word}</Tag>
            </div>
            <div className="row" style={{ gap: 4 }} aria-label="Next 7 days">
              {x.days.map((d) => (
                <div key={d.day} title={`${d.day}: ${d.state === 'working' ? `${d.freeHours} h free, ${d.tattooHours} h tattoo` : stageLabel(d.state)}`} style={{ flex: 1, height: 8, borderRadius: 4, background: d.state !== 'working' ? 'var(--surface-3)' : d.freeHours < 1 ? toneColor.red : d.tattooHours > 0 ? toneColor.orange : toneColor.green }} />
              ))}
              <span style={{ marginLeft: 8 }}><Tag tone={WORK[x.workload]}>{stageLabel(x.workload)}</Tag></span>
            </div>
          </Card>
        );
      })}
    </>
  );
}

type Esc = { id: number; designId: string; studioCode: string; label: string; status: string; ownerRole: string; escalationOwner?: string; responseOverdue: boolean; clientName: string | null; category: string; note: string | null; rootCause: string | null };

/** Studio Manager → Alerts: escalations to acknowledge and resolve. */
export function LiveAlertsTab() {
  const { call } = useApi();
  const list = useApiData<Esc[]>('escalations?status=open');
  const causes = useApiData<string[]>('escalations/root-causes');
  const [resolving, setResolving] = useState<number | null>(null);
  const [cause, setCause] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => (list.reload(), setResolving(null), setCause('')), (e: Error) => setErr(e.message));
  return (
    <>
      {err && <Notice>{err}</Notice>}
      {list.data?.length === 0 && <div className="muted">Nothing needs you right now.</div>}
      {list.data?.map((e) => (
        <Card key={e.id} size="lg" className="stack" style={{ gap: 10, borderRadius: 20 }}>
          <div className="row row--between">
            <Tag tone={e.responseOverdue ? 'red' : 'orange'}>{e.label}</Tag>
            <span className="muted" style={{ fontSize: 14 }}>{stageLabel(e.status)}</span>
          </div>
          <Link to={paths.design(e.designId)} style={{ fontSize: 18, fontWeight: 700 }}>{e.clientName} — {e.category}</Link>
          <div className="muted" style={{ fontSize: 14 }}>
            {e.designId} · owner {stageLabel(e.ownerRole)}{e.escalationOwner ? `, then ${stageLabel(e.escalationOwner)}` : ''}{e.responseOverdue ? ' · response overdue' : ''}
            {e.note ? ` · ${e.note}` : ''}
          </div>
          {['open', 'reopened'].includes(e.status) && <Button size="md" variant="outline" onClick={() => run(call(`escalations/${e.id}/ack`, { method: 'POST' }))}>I'm on it</Button>}
          {resolving === e.id ? (
            <>
              <div className="chip-row">
                {(causes.data ?? []).map((c) => (
                  <Chip key={c} small selected={cause === c} onClick={() => setCause(c)}>{c}</Chip>
                ))}
              </div>
              <Button size="md" disabled={!cause} onClick={() => run(call(`escalations/${e.id}/resolve`, { method: 'POST', body: { rootCause: cause } }))}>Resolve</Button>
            </>
          ) : (
            <Button size="md" onClick={() => setResolving(e.id)}>Resolve…</Button>
          )}
        </Card>
      ))}
    </>
  );
}

type Checkin = { id: number; designId: string; clientName: string | null; category: string; day: number; due: string; status: string; note: string | null };
const CK: Record<string, Tone> = { due: 'orange', sent: 'blue', fine: 'green', concern: 'red', no_reply: 'neutral', done: 'green' };

/** Aftercare: real check-ins created when a tattoo is completed. */
export function LiveAftercareList() {
  const { call } = useApi();
  const [f, setF] = useState<string>('');
  const list = useApiData<Checkin[]>(`aftercare${f ? `?status=${f}` : ''}`, [f]);
  const [err, setErr] = useState<string | null>(null);
  const set = (id: number, status: string) => call(`aftercare/${id}`, { method: 'PATCH', body: { status } }).then(list.reload, (e: Error) => setErr(e.message));
  return (
    <>
      <div className="row" style={{ gap: 8, overflowX: 'auto' }}>
        {[['', 'All'], ['due', 'Due'], ['concern', 'Concerns'], ['fine', 'Fine']].map(([k, l]) => (
          <Chip key={k} small selected={f === k} onClick={() => setF(k)}>{l}</Chip>
        ))}
      </div>
      {err && <Notice>{err}</Notice>}
      {list.data?.length === 0 && <div className="muted">No check-ins here. They start when a tattoo is marked completed.</div>}
      {list.data?.map((c) => (
        <Card key={c.id} className="stack" style={{ gap: 8 }}>
          <div className="row">
            <div style={{ width: 48, height: 48, borderRadius: 14, background: 'var(--surface-3)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <span style={{ fontSize: 10, fontWeight: 700 }}>DAY</span>
              <span style={{ fontSize: 17, fontWeight: 700 }}>{c.day}</span>
            </div>
            <div className="grow">
              <Link to={paths.design(c.designId)} style={{ fontSize: 17, fontWeight: 600 }}>{c.clientName} — {c.category}</Link>
              <div className="muted" style={{ fontSize: 14, marginTop: 3 }}>Due {c.due}{c.note ? ` · ${c.note}` : ''}</div>
            </div>
            <Tag tone={CK[c.status] ?? 'neutral'}>{stageLabel(c.status)}</Tag>
          </div>
          {['due', 'sent', 'no_reply'].includes(c.status) && (
            <div className="chip-row">
              <Chip small selected={false} onClick={() => set(c.id, 'sent')}>Sent</Chip>
              <Chip small selected={false} onClick={() => set(c.id, 'fine')}>Healing well</Chip>
              <Chip small selected={false} onClick={() => set(c.id, 'concern')}>Concern → studio</Chip>
              <Chip small selected={false} onClick={() => set(c.id, 'no_reply')}>No reply</Chip>
            </div>
          )}
        </Card>
      ))}
    </>
  );
}

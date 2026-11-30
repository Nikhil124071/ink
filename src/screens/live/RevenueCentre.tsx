/**
 * R6 leadership panels: grouped revenue (studio / cluster / month / year), today's recovery
 * queue, target capacity, the three-year history engine, and management reports.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useApiData } from '../../api/ApiProvider';
import { authHeaders } from '../../api/authHeaders';
import { inr, stageLabel } from '../../api/types';
import { Button, Notice, SampleBadge, Segmented, Tag } from '../../components/ui';
import { paths } from '../../routes';

type Group = { key: string; designs: number; booked: number; invoiced: number; received: number; outstanding: number; realised: number; blocked: number; atRisk: number; recoverable: number; confirmedAppointments: number | null; targetAchievementPct: number | null };
type Command = { group: string; definitions: Record<string, string>; dataSources: string[]; totals: Group; groups: Group[] };

const tableStyle = { width: '100%', borderCollapse: 'collapse' as const, fontSize: 14 };
const th = { textAlign: 'right' as const, color: 'var(--text-3)', fontWeight: 600, padding: '6px 8px', whiteSpace: 'nowrap' as const };
const td = { textAlign: 'right' as const, padding: '6px 8px', borderTop: '1px solid var(--divider)', whiteSpace: 'nowrap' as const };

export function RevenueByGroup() {
  const [group, setGroup] = useState<'studio' | 'cluster' | 'month' | 'year'>('studio');
  const [showDefs, setShowDefs] = useState(false);
  const c = useApiData<Command>(`revenue/command?group=${group}`, [group]);
  return (
    <section className="panel">
      <div className="row row--between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <h2 className="section-title">Revenue by {group}</h2>
        <Segmented options={[{ key: 'studio', label: 'Studio' }, { key: 'cluster', label: 'Cluster' }, { key: 'month', label: 'Month' }, { key: 'year', label: 'Year' }]} value={group} onChange={setGroup} />
      </div>
      {c.error && <Notice>{c.error}</Notice>}
      {c.data && (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={{ ...th, textAlign: 'left' }}>{group[0].toUpperCase() + group.slice(1)}</th>
                  <th style={th}>Booked</th><th style={th}>Invoiced</th><th style={th}>Received</th><th style={th}>Outstanding</th><th style={th}>Blocked</th><th style={th}>At risk</th><th style={th}>Recoverable</th>
                  {(group === 'studio' || group === 'cluster') && <th style={th}>M1 to date</th>}
                </tr>
              </thead>
              <tbody>
                {c.data.groups.map((g) => (
                  <tr key={g.key}>
                    <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>{g.key}</td>
                    <td style={td}>{inr(g.booked)}</td><td style={td}>{inr(g.invoiced)}</td><td style={td}>{inr(g.received)}</td><td style={td}>{inr(g.outstanding)}</td>
                    <td style={{ ...td, color: 'var(--orange-text)' }}>{inr(g.blocked)}</td><td style={{ ...td, color: 'var(--red-text)' }}>{inr(g.atRisk)}</td><td style={td}>{inr(g.recoverable)}</td>
                    {(group === 'studio' || group === 'cluster') && <td style={td}>{g.targetAchievementPct === null ? '—' : `${g.targetAchievementPct}%`}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="chip chip--sm" aria-expanded={showDefs} onClick={() => setShowDefs(!showDefs)}>{showDefs ? 'Hide definitions' : 'What do these mean?'}</button>
          {showDefs && (
            <div className="stack" style={{ gap: 4 }}>
              {Object.values(c.data.definitions).map((d) => <div key={d} className="fine-print">{d}</div>)}
            </div>
          )}
        </>
      )}
    </section>
  );
}

type QueueItem = { designId: string; studioCode: string; clientName: string | null; actionId: number | null; recoverable: number; reason: string | null; recommendedAction: string | null; responsible: { name: string | null } | null; deadline: string | null; overdue: boolean; clientStatus: string; designStatus: string; suggestedAppointment: { date: string; start: string; artistName?: string } | null };
type Queue = { date: string; dataSources: string[]; method: string; summary: { openActions: number; overdue: number; recoverableInQueue: number; unownedRecoverable: number }; actions: QueueItem[]; unowned: QueueItem[] };

export function RecoveryQueue() {
  const { call } = useApi();
  const q = useApiData<Queue>('revenue/recovery/queue');
  const [err, setErr] = useState<string | null>(null);
  const row = (x: QueueItem, owned: boolean) => (
    <div key={x.designId} className="list-row">
      {owned ? <Tag tone={x.overdue ? 'red' : 'orange'}>{x.overdue ? 'Overdue' : `Due ${x.deadline ?? '—'}`}</Tag> : <Tag tone="neutral">No owner</Tag>}
      <div style={{ flex: 1, minWidth: 200 }}>
        <Link to={paths.design(x.designId)} style={{ fontSize: 16, fontWeight: 600 }}>{x.clientName ?? 'Client'} · {x.designId}</Link>
        <div className="muted" style={{ fontSize: 14, marginTop: 3 }}>
          {x.recommendedAction} — {x.reason} · {stageLabel(x.designStatus)} · {x.clientStatus}
          {owned && x.responsible?.name ? ` · ${x.responsible.name}` : ''}
          {x.suggestedAppointment ? ` · offer ${x.suggestedAppointment.date} ${x.suggestedAppointment.start}${x.suggestedAppointment.artistName ? ` with ${x.suggestedAppointment.artistName}` : ''}` : ''}
        </div>
      </div>
      <div style={{ textAlign: 'right', fontSize: 14 }}>
        <div><strong>{inr(x.recoverable)}</strong></div>
        {!owned && (
          <Button size="md" variant="outline" style={{ height: 36, fontSize: 14 }} onClick={() => call('revenue/recovery', { method: 'POST', body: { designId: x.designId } }).then(q.reload, (e: Error) => setErr(e.message))}>
            Take it
          </Button>
        )}
      </div>
    </div>
  );
  return (
    <section className="panel">
      <h2 className="section-title">Today's recovery queue</h2>
      {q.data && <div className="muted" style={{ fontSize: 14 }}>{q.data.summary.openActions} open action(s), {q.data.summary.overdue} overdue, {inr(q.data.summary.recoverableInQueue)} in hand · {inr(q.data.summary.unownedRecoverable)} nobody owns yet.</div>}
      {(q.error || err) && <Notice>{q.error ?? err}</Notice>}
      {q.data?.actions.map((x) => row(x, true))}
      {q.data && q.data.unowned.length > 0 && <div style={{ fontWeight: 700, marginTop: 8 }}>Best opportunities without an owner</div>}
      {q.data?.unowned.slice(0, 8).map((x) => row(x, false))}
      {q.data && <div className="fine-print">{q.data.method}</div>}
    </section>
  );
}

type Capacity = { scenario: string; targetGap: number; confirmedAhead: number; remainingCapacityHours: number; capacitySessions: number; recommendedAdditionalAppointments: number | null; capacityLimited: boolean; explanation: string; hasTargets: boolean };

export function TargetCapacity() {
  const [sc, setSc] = useState('M1');
  const c = useApiData<Capacity>(`targets/capacity?scenario=${sc}`, [sc]);
  if (c.data && !c.data.hasTargets) return null;
  return (
    <section className="panel">
      <div className="row row--between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <h2 className="section-title">Closing the gap</h2>
        <Segmented options={['M1', 'M2', 'M3', 'M4', 'M5'].map((k) => ({ key: k, label: k }))} value={sc} onChange={setSc} />
      </div>
      {c.error && <Notice>{c.error}</Notice>}
      {c.data && (
        <>
          <div style={{ fontSize: 17 }}>
            {c.data.recommendedAdditionalAppointments === null ? 'Not enough booking history to size this.' : c.data.targetGap === 0 ? `${sc} is covered by collections and confirmed bookings.` : c.data.capacitySessions === 0 ? 'No free tattoo capacity is left this month, so the gap cannot be closed with new appointments.' : <>About <strong>{c.data.recommendedAdditionalAppointments}</strong> more appointment(s) this month{c.data.capacityLimited ? ' — the most free capacity allows' : ''}.</>}
          </div>
          <div className="muted" style={{ fontSize: 14 }}>Gap after confirmed bookings {inr(c.data.targetGap)} · {inr(c.data.confirmedAhead)} already confirmed · {c.data.remainingCapacityHours} free artist-hours ({c.data.capacitySessions} sessions)</div>
          <div className="fine-print">{c.data.explanation}</div>
        </>
      )}
    </section>
  );
}

type History = { basis: string; note: string; dataSources: string[]; withoutBookingYear: number; years: { year: string; designs: number; booked: number; received: number; outstanding: number; serviceCommenced: number; closedWon: number; cancelled: number; refunded: number; unrealisedEligible: number; unrealisedEligibleDesigns: number }[] };

export function HistoryEngine() {
  const [basis, setBasis] = useState<'consultation' | 'booking'>('consultation');
  const h = useApiData<History>(`revenue/history-engine?basis=${basis}`, [basis]);
  return (
    <section className="panel">
      <div className="row row--between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <h2 className="section-title">Three-year view</h2>
        <Segmented options={[{ key: 'consultation', label: 'By consultation year' }, { key: 'booking', label: 'By booking year' }]} value={basis} onChange={setBasis} />
      </div>
      {h.error && <Notice>{h.error}</Notice>}
      {h.data && (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr><th style={{ ...th, textAlign: 'left' }}>Year</th><th style={th}>Designs</th><th style={th}>Booked</th><th style={th}>Received</th><th style={th}>Outstanding</th><th style={th}>Done</th><th style={th}>Cancelled</th><th style={th}>Refunds</th><th style={th}>Unrealised (eligible)</th></tr>
              </thead>
              <tbody>
                {h.data.years.map((y) => (
                  <tr key={y.year}>
                    <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>{y.year}</td><td style={td}>{y.designs}</td><td style={td}>{inr(y.booked)}</td><td style={td}>{inr(y.received)}</td><td style={td}>{inr(y.outstanding)}</td>
                    <td style={td}>{y.closedWon}</td><td style={td}>{y.cancelled}</td><td style={td}>{inr(y.refunded)}</td><td style={{ ...td, color: 'var(--orange-text)' }}>{inr(y.unrealisedEligible)} ({y.unrealisedEligibleDesigns})</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="fine-print">{h.data.note}{h.data.withoutBookingYear ? ` ${h.data.withoutBookingYear} design(s) have no payment yet, so no booking year.` : ''}</div>
        </>
      )}
    </section>
  );
}

type Report = { kind: string; period: { start: string; end: string }; scope: string; includesFinancials: boolean; dataSources: string[]; sections: { key: string; title: string; summary: string; restricted?: boolean; table?: { title: string; columns: string[]; rows: (string | number | null)[][] } }[] };

export function ReportsView() {
  const { me } = useApi();
  const [kind, setKind] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const r = useApiData<Report>(`reports/${kind}`, [kind]);
  const [err, setErr] = useState<string | null>(null);
  const download = async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}api/reports/${kind}/export`, { headers: authHeaders() });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? `Error ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `aliens-${kind}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row row--between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <Segmented options={[{ key: 'daily', label: 'Daily' }, { key: 'weekly', label: 'Weekly' }, { key: 'monthly', label: 'Monthly' }]} value={kind} onChange={setKind} />
        {me?.can.export && <Button variant="outline" size="md" onClick={download}>Download CSV</Button>}
      </div>
      {r.data?.dataSources.includes('simulated') && <SampleBadge>SIMULATED records · scheduled sending stays off until you approve recipients</SampleBadge>}
      {(r.error || err) && <Notice>{r.error ?? err}</Notice>}
      {r.loading && <div className="muted" role="status">Building the report…</div>}
      {r.data && <div className="muted">{r.data.period.start === r.data.period.end ? r.data.period.end : `${r.data.period.start} to ${r.data.period.end}`} · scope {r.data.scope}{r.data.includesFinancials ? '' : ' · without financial figures'}</div>}
      {r.data?.sections.map((s) => (
        <section key={s.key} className="panel">
          <h2 className="section-title">{s.title}</h2>
          <div style={{ fontSize: 16, color: s.restricted ? 'var(--text-3)' : undefined }}>{s.summary}</div>
          {s.table && s.table.rows.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table style={tableStyle}>
                <thead><tr>{s.table.columns.map((c, i) => <th key={c} style={{ ...th, textAlign: i === 0 ? 'left' : 'right' }}>{c}</th>)}</tr></thead>
                <tbody>
                  {s.table.rows.slice(0, 15).map((row, i) => (
                    <tr key={i}>{row.map((v, j) => <td key={j} style={{ ...td, textAlign: j === 0 ? 'left' : 'right' }}>{v ?? '—'}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

type Exec = {
  dataSources: string[];
  business: { booked: number; received: number; outstanding: number; targetAchievementPct: number | null; atRisk: number; recoverable: number; blocked: number } | null;
  operations: { activeDesigns: number; overdueDesigns: number; openReplyBreaches: number; openActions: number | null; overdueActions: number | null; actionsClosedOnTimePct: number | null };
  clientExperience: { averageStars: number | null; ratings: number; nps: number | null; openEscalations: number };
  designPerformance: { approved30d: number; onTimePct: number | null; firstDraftPct: number | null };
  workforce: { artists: number; availableNow: number; overloaded: number; utilisationPct: number | null } | null;
  decisions: { text: string; link: string }[];
};

function Tile({ title, children, to }: { title: string; children: React.ReactNode; to: string }) {
  return (
    <Link to={to} className="panel" style={{ display: 'block' }}>
      <div className="muted" style={{ fontSize: 14, fontWeight: 600 }}>{title} →</div>
      <div className="stack" style={{ gap: 4, marginTop: 8 }}>{children}</div>
    </Link>
  );
}
const Big = ({ children, color }: { children: React.ReactNode; color?: string }) => <div style={{ fontSize: 28, fontWeight: 700, color }}>{children}</div>;
const Small = ({ children }: { children: React.ReactNode }) => <div className="muted" style={{ fontSize: 14 }}>{children}</div>;
const pct = (v: number | null) => (v === null ? '—' : `${v}%`);

/** Executive overview: six health areas and the decisions that need leadership. Each tile drills down. */
export function ExecutiveView() {
  const e = useApiData<Exec>('executive');
  if (e.error) return <Notice>{e.error}</Notice>;
  if (!e.data) return <div className="muted" role="status">Loading…</div>;
  const x = e.data;
  return (
    <div className="stack" style={{ gap: 16 }}>
      {x.dataSources.includes('simulated') && <SampleBadge>SIMULATED records · the structure is real, the numbers are not</SampleBadge>}
      <section className="panel">
        <h2 className="section-title">Decisions for you</h2>
        {x.decisions.length === 0 && <div className="muted">Nothing needs a leadership decision right now.</div>}
        {x.decisions.map((d) => (
          <Link key={d.text} to={d.link} className="list-row" style={{ display: 'flex' }}>
            <span style={{ fontSize: 16 }}>{d.text}</span>
          </Link>
        ))}
      </section>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 12 }}>
        {x.business && (
          <Tile title="Business health" to="/leadership?view=revenue">
            <Big>{pct(x.business.targetAchievementPct)}</Big>
            <Small>of the M1 target to date · {inr(x.business.received)} received</Small>
            <Small>{inr(x.business.atRisk)} at risk · {inr(x.business.recoverable)} recoverable</Small>
          </Tile>
        )}
        <Tile title="Operational health" to={paths.ops}>
          <Big color={x.operations.overdueDesigns ? 'var(--red-text)' : undefined}>{x.operations.overdueDesigns}</Big>
          <Small>overdue designs of {x.operations.activeDesigns} active</Small>
          <Small>{x.operations.openActions ?? '—'} open actions · {x.operations.overdueActions ?? '—'} overdue · {pct(x.operations.actionsClosedOnTimePct)} closed on time</Small>
        </Tile>
        <Tile title="Client experience" to="/leadership?view=nps">
          <Big>{x.clientExperience.averageStars === null ? '—' : `${x.clientExperience.averageStars}/5`}</Big>
          <Small>{x.clientExperience.ratings} ratings{x.clientExperience.nps === null ? '' : ` · NPS ${x.clientExperience.nps}`}</Small>
          <Small>{x.clientExperience.openEscalations} open escalations · {x.operations.openReplyBreaches} reply breaches</Small>
        </Tile>
        <Tile title="Design performance" to={paths.ops}>
          <Big>{pct(x.designPerformance.onTimePct)}</Big>
          <Small>on time · {x.designPerformance.approved30d} approved in 30 days</Small>
          <Small>{pct(x.designPerformance.firstDraftPct)} approved on the first draft</Small>
        </Tile>
        {x.workforce && (
          <Tile title="Workforce capacity" to="/ops?tab=capacity">
            <Big>{pct(x.workforce.utilisationPct)}</Big>
            <Small>tattoo utilisation next 7 days · {x.workforce.availableNow} of {x.workforce.artists} free now</Small>
            <Small>{x.workforce.overloaded} artist(s) over capacity</Small>
          </Tile>
        )}
        {x.business && (
          <Tile title="Revenue intelligence" to="/leadership?view=revenue">
            <Big color="var(--orange-text)">{inr(x.business.blocked)}</Big>
            <Small>blocked in designs not yet approved</Small>
            <Small>{inr(x.business.outstanding)} outstanding in total</Small>
          </Tile>
        )}
      </div>
    </div>
  );
}

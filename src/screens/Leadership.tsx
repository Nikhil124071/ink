import { useEffect, useState } from 'react';
import { useApi, useApiData } from '../api/ApiProvider';
import { inr, type Summary } from '../api/types';
import { LiveQualityView, LiveRevenueView } from './live/LiveRevenue';
import { ExecutiveView, ReportsView } from './live/RevenueCentre';
import { HeaderTools } from '../components/HeaderTools';
import { ActionQueue } from '../components/ActionQueue';
import { useSearchParams } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { paths } from '../routes';
import { ConfirmButton, Notice, Segmented, Tag, toneColor, type Tone, SampleBadge, todayLabel } from '../components/ui';

type View = 'overview' | 'ops' | 'revenue' | 'nps' | 'reports';
const views: { key: View; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'ops', label: 'Design Ops' },
  { key: 'revenue', label: 'Revenue (ARI)' },
  { key: 'nps', label: 'Quality & NPS' },
  { key: 'reports', label: 'Reports' },
];

const kpis: { value: string; label: string; tone?: Tone }[] = [
  { value: '248', label: 'Active designs' },
  { value: '₹86.4L', label: 'Pending revenue' },
  { value: '23', label: 'Overdue', tone: 'red' },
  { value: '12', label: 'Clients at risk', tone: 'orange' },
  { value: '48 min', label: 'Average reply' },
  { value: '92%', label: 'On-time designs', tone: 'green' },
];

const urgent: { tag: string; tone: Tone; title: string; why: string; owner: string }[] = [
  { tag: 'Refund risk', tone: 'red', title: 'Aarav — Shiva · ₹95,000 · Indiranagar', why: 'Happiness 34/100. 3 unanswered follow-ups, unhappy with 2nd change.', owner: 'Studio Manager' },
  { tag: 'HVT delay', tone: 'orange', title: 'Kabir — Mandala back piece · Pune', why: 'Deadline in 3 hrs, design 40% done.', owner: 'Design Ops' },
  { tag: 'Overloaded', tone: 'blue', title: 'Vikram · 9 open designs', why: '3 likely to miss deadline. AI suggests moving 1 to Arjun.', owner: 'Artist Manager' },
];

const pipeline: { label: string; n: number; pct: number; tone: Tone }[] = [
  { label: 'Waiting for artist', n: 37, pct: 30, tone: 'red' },
  { label: 'Being designed', n: 87, pct: 70, tone: 'blue' },
  { label: 'Waiting for client', n: 54, pct: 44, tone: 'orange' },
  { label: 'Changes asked', n: 25, pct: 20, tone: 'orange' },
  { label: 'Approved', n: 45, pct: 36, tone: 'green' },
];

const ladder: { t: string; who: string; color: string }[] = [
  { t: '1 hr', who: 'Early warning to artist', color: 'var(--border-button)' },
  { t: '2 hrs', who: 'Artist, Studio Manager, Design Ops', color: toneColor.orange },
  { t: '3 hrs', who: 'Repeat alert', color: toneColor.orange },
  { t: '4 hrs', who: 'Cluster Manager', color: toneColor.red },
  { t: '6 hrs', who: 'High risk', color: toneColor.red },
  { t: '24 hrs', who: 'Critical · Directors', color: toneColor.red },
];

const week: { day: string; amt: string; pct: number; tone: Tone }[] = [
  { day: 'Mon', amt: '₹1.6L', pct: 53, tone: 'green' },
  { day: 'Tue', amt: '₹1.2L', pct: 40, tone: 'orange' },
  { day: 'Wed', amt: '₹2.4L', pct: 80, tone: 'green' },
  { day: 'Thu', amt: '₹1.8L', pct: 60, tone: 'green' },
  { day: 'Fri', amt: '₹2.1L', pct: 70, tone: 'green' },
  { day: 'Sat', amt: '₹1.9L', pct: 63, tone: 'green' },
  { day: 'Sun', amt: '₹0.7L', pct: 23, tone: 'orange' },
];

const slots = [
  { day: 'Tuesday', amt: '₹70,000', sub: 'Vikram is free 12–6 PM. Nisha koi sleeve session 1. Design approved.' },
  { day: 'Sunday', amt: '₹85,000', sub: 'Riya and Arjun free. Two HVT clients asked for weekends.' },
];

const lowRatings = [
  { stars: '2★', who: 'Pooja · Script · Koramangala', said: 'Took 5 days for one change', cause: 'artist on leave, not reassigned', due: 'Mon' },
  { stars: '3★', who: 'Rahul · Wolf · Hyderabad', said: 'Design was not what I asked', cause: 'incomplete brief at consultation', due: 'Tue' },
];

function KpiCard({ value, label, color }: { value: string; label: string; color?: string }) {
  return (
    <div className="stat" style={{ borderRadius: 20, padding: 18 }}>
      <div className="stat__value" style={{ color }}>{value}</div>
      <div className="stat__label" style={{ fontSize: 15, marginTop: 4 }}>{label}</div>
    </div>
  );
}

function AutoGrid({ min, children }: { min: number; children: React.ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 40%), 1fr))`, gap: 12 }}>{children}</div>;
}

function liveKpis(sm: Summary): typeof kpis {
  return [
    { value: String(sm.activeDesigns), label: 'Active designs' },
    ...(sm.pendingRevenue !== undefined ? [{ value: inr(sm.pendingRevenue), label: 'Pending revenue' }] : []),
    { value: String(sm.overdue), label: 'Overdue', tone: 'red' as const },
    { value: String(sm.unassigned), label: 'Waiting for an artist', tone: 'orange' as const },
    { value: String(sm.replyBreached), label: 'Replies late (2 working h)', tone: 'red' as const },
    { value: String(sm.highValueAtRisk), label: 'High-value at risk', tone: 'orange' as const },
  ];
}

function livePipeline(sm: Summary): typeof pipeline {
  const n = (...ks: string[]) => ks.reduce((a, k) => a + (sm.byStage[k] ?? 0), 0);
  const rows = [
    { label: 'Waiting for artist', n: n('request_raised'), tone: 'red' as const },
    { label: 'Being designed', n: n('artist_assigned', 'briefing', 'in_progress'), tone: 'blue' as const },
    { label: 'Waiting for client', n: n('first_draft_shared', 'client_feedback'), tone: 'orange' as const },
    { label: 'Changes asked', n: n('revision'), tone: 'orange' as const },
    { label: 'Approved', n: n('approved', 'appointment_confirmed'), tone: 'green' as const },
  ];
  const max = Math.max(1, ...rows.map((r) => r.n));
  return rows.map((r) => ({ ...r, pct: Math.round((r.n / max) * 100) }));
}

function OpsView() {
  const live = useApiData<Summary>('summary');
  const sm = live.data;
  const kpiRows = sm ? liveKpis(sm) : kpis;
  const pipeRows = sm ? livePipeline(sm) : pipeline;
  return (
    <div className="stack" style={{ gap: 24 }}>
      {sm && (
        <SampleBadge>
          {`Numbers, pipeline and actions from the design registry and Action Centre${sm.dataSource.some((d) => d !== 'live') ? ' · SIMULATED records' : ''}`}
        </SampleBadge>
      )}
      <AutoGrid min={180}>
        {kpiRows.map((k) => (
          <KpiCard key={k.label} value={k.value} label={k.label} color={k.tone && toneColor[k.tone]} />
        ))}
      </AutoGrid>

      <div className="panel-row">
        <section className="panel panel--main">
          <h2 className="section-title">Needs attention now</h2>
          {sm ? <ActionQueue limit={4} /> : urgent.map((u) => (
            <div key={u.title} className="list-row">
              <span style={{ fontSize: 13 }}>
                <Tag tone={u.tone}>{u.tag}</Tag>
              </span>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ fontSize: 18, fontWeight: 600 }}>{u.title}</div>
                <div className="muted" style={{ fontSize: 15, marginTop: 3 }}>{u.why}</div>
              </div>
              <div className="muted" style={{ fontSize: 14 }}>
                Owner: <span style={{ color: 'var(--text)', fontWeight: 600 }}>{u.owner}</span>
              </div>
            </div>
          ))}
        </section>
        <section className="panel panel--side" style={{ gap: 12 }}>
          <h2 className="section-title">Design pipeline</h2>
          {pipeRows.map((p) => (
            <div key={p.label}>
              <div className="row row--between" style={{ fontSize: 15 }}>
                <span style={{ color: 'var(--text-2)' }}>{p.label}</span>
                <span style={{ fontWeight: 700 }}>{p.n}</span>
              </div>
              <div className="bar-track">
                <div className="bar-fill" style={{ width: `${p.pct}%`, background: toneColor[p.tone] }} />
              </div>
            </div>
          ))}
        </section>
      </div>

      <section className="panel" style={{ gap: 0 }}>
        <h2 className="section-title" style={{ marginBottom: 6 }}>When a reply is late</h2>
        <div className="muted" style={{ fontSize: 15, marginBottom: 16 }}>AI auto-replies never stop the clock. Alerts stop when a person replies.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 40%), 1fr))', gap: 10 }}>
          {ladder.map((l) => (
            <div key={l.t} style={{ background: 'var(--surface)', borderRadius: 16, padding: 14, borderTop: `3px solid ${l.color}` }}>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{l.t}</div>
              <div style={{ fontSize: 14, color: 'var(--text-2)', marginTop: 4, lineHeight: 1.4 }}>{l.who}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function RevenueView() {
  const [offered, setOffered] = useState<Record<string, boolean>>({});
  return (
    <div className="panel-row">
      <section className="panel panel--main" style={{ gap: 16 }}>
        <h2 className="section-title">ARI · This week, Bengaluru</h2>
        <div className="row" style={{ gap: 28, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {[
            ['₹15.0L', 'Target'],
            ['₹11.7L', 'Booked'],
            ['₹3.3L', 'Gap', toneColor.orange],
          ].map(([v, l, c]) => (
            <div key={l}>
              <div style={{ fontSize: 34, fontWeight: 700, color: c }}>{v}</div>
              <div className="muted" style={{ fontSize: 15 }}>{l}</div>
            </div>
          ))}
        </div>
        <div
          role="img"
          aria-label="Revenue booked per day this week"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 8, alignItems: 'end', height: 180 }}
        >
          {week.map((d) => (
            <div key={d.day} className="stack" style={{ alignItems: 'center', gap: 6, height: '100%', justifyContent: 'flex-end' }}>
              <div className="muted" style={{ fontSize: 12 }}>{d.amt}</div>
              <div style={{ width: '100%', borderRadius: 8, height: `${d.pct}%`, background: toneColor[d.tone] }} />
              <div style={{ fontSize: 14, fontWeight: 600 }}>{d.day}</div>
            </div>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 14 }}>Revenue targets never override offs, breaks or station limits.</div>
      </section>
      <section className="panel panel--side" style={{ flexBasis: 340, gap: 12 }}>
        <h2 className="section-title">AI suggests booking</h2>
        {slots.map((s) => (
          <div key={s.day} className="stack" style={{ background: 'var(--surface)', borderRadius: 16, padding: 16 }}>
            <div className="row row--between" style={{ fontSize: 17, fontWeight: 700 }}>
              <span>{s.day}</span>
              <span style={{ color: 'var(--green-text)' }}>{s.amt}</span>
            </div>
            <div className="muted" style={{ fontSize: 14, marginTop: 6, lineHeight: 1.45, marginBottom: 12 }}>{s.sub}</div>
            <ConfirmButton
              size="md"
              done={!!offered[s.day]}
              onClick={() => setOffered({ ...offered, [s.day]: true })}
              label="Offer this slot"
              doneLabel="Offered to client"
            />
          </div>
        ))}
      </section>
    </div>
  );
}

function NpsView() {
  return (
    <div className="stack" style={{ gap: 16 }}>
      <Notice style={{ padding: '12px 16px' }}>
        Confidential · Cluster Manager and above only. Artists, Team Leaders and Studio Managers cannot see individual ratings.
      </Notice>
      <AutoGrid min={200}>
        <KpiCard value="4.7" label="Average stars" />
        <KpiCard value="+72" label="NPS" color={toneColor.green} />
        <KpiCard value="86" label="AI happiness (estimate)" />
        <KpiCard value="4" label="Low ratings to review" color={toneColor.red} />
      </AutoGrid>
      <section className="panel" style={{ gap: 0 }}>
        <h2 className="section-title" style={{ marginBottom: 10 }}>Low ratings · corrective cases</h2>
        {lowRatings.map((r) => (
          <div key={r.who} className="list-row">
            <span style={{ fontSize: 20, fontWeight: 700, color: toneColor.red, width: 60 }}>{r.stars}</span>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontSize: 17, fontWeight: 600 }}>{r.who}</div>
              <div className="muted" style={{ fontSize: 15, marginTop: 3 }}>
                “{r.said}” · AI cause: {r.cause}
              </div>
            </div>
            <span className="muted" style={{ fontSize: 14 }}>Due {r.due}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

export default function Leadership() {
  const api = useApi();
  const [params] = useSearchParams();
  const asked = params.get('view') as View | null;
  const [view, setView] = useState<View>(asked && views.some((v) => v.key === asked) ? asked : api.status === 'ready' ? 'overview' : 'ops');
  const [chosen, setChosen] = useState(!!asked);
  // Signed-in leadership lands on the overview once sign-in finishes, unless they already picked a view.
  useEffect(() => {
    const exec = ['system_admin', 'director', 'director_artistry', 'director_revenue', 'design_ops_manager', 'cluster_manager'].includes(api.me?.role ?? '');
    if (api.status === 'ready' && !chosen) setView(exec ? 'overview' : 'ops');
  }, [api.status, api.me?.role, chosen]);
  const pick = (v: View) => (setChosen(true), setView(v));
  return (
    <div className="desk">
      <div className="desk__inner">
        <header className="desk-header">
          <div className="row" style={{ gap: 28, flexWrap: 'wrap' }}>
            <div className="brand" style={{ fontSize: 26 }}>ALIENS.</div>
            <Segmented options={views} value={view} onChange={pick} />
          </div>
          <div className="row muted" style={{ gap: 10, fontSize: 15 }}>
            {api.status === 'ready' && api.me ? (api.me.studios.includes('*') ? 'All studios' : api.me.clusters.length ? `Cluster ${api.me.clusters.join(', ')}` : api.me.studios.join(', ')) : 'All studios · This week'}
            <HeaderTools />
            <Link to={paths.artist} className="role-pill" style={{ height: 40, padding: '0 16px' }}>Artist view</Link>
          </div>
        </header>

        <div>
          <h1 style={{ fontSize: 36, fontWeight: 700, letterSpacing: -0.8 }}>{api.status === 'ready' && api.me ? `Hello, ${api.me.name.split(' ')[0]}.` : 'Good evening. 3 things need you today.'}</h1>
          <div className="muted" style={{ marginTop: 8, fontSize: 17 }}>{todayLabel()}</div>
          <div style={{ marginTop: 10 }}>
            <SampleBadge>
              {api.status === 'ready' ? 'SIMULATOR data until the database and Zoho are connected · labels on each view say exactly what is shown' : 'SAMPLE DATA · every number on this page is illustrative'}
            </SampleBadge>
          </div>
        </div>

        {view === 'overview' && (api.status === 'ready' ? <ExecutiveView /> : <Notice>Sign in for the organisation overview. It uses live records only.</Notice>)}
        {view === 'ops' && <OpsView />}
        {view === 'revenue' && (api.status === 'ready' && api.me?.can.view_financials ? <LiveRevenueView /> : <RevenueView />)}
        {view === 'nps' && (api.status === 'ready' ? <LiveQualityView /> : <NpsView />)}
        {view === 'reports' && (api.status === 'ready' ? <ReportsView /> : <Notice>Sign in to run reports. Reports use live records only.</Notice>)}
      </div>
    </div>
  );
}

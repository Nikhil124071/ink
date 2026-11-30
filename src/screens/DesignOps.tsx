/**
 * Design Ops command centre (R4): actions, skill coverage, live capacity, workforce and training.
 * One tab at a time, plain words, drill-down by tapping; no dashboard wall.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useApiData } from '../api/ApiProvider';
import { ActionQueue } from '../components/ActionQueue';
import { AppHeader, BottomNav, Button, Card, Notice, PageTitle, PhoneScreen, RolePill, SampleBadge, ScrollArea, Segmented, Stat, StatGrid, Tag, type Tone } from '../components/ui';
import { paths } from '../routes';
import { HeaderTools } from '../components/HeaderTools';

type TabKey = 'actions' | 'skills' | 'capacity' | 'people';
const tabs: { key: TabKey; label: string }[] = [
  { key: 'actions', label: 'Actions' },
  { key: 'skills', label: 'Skills' },
  { key: 'capacity', label: 'Capacity' },
  { key: 'people', label: 'People' },
];
const headings: Record<TabKey, string> = { actions: 'What needs doing', skills: 'Skill coverage', capacity: 'Who is free', people: 'Workforce & training' };

type Stats = { open: number; overdue: number; bySeverity: Record<string, number>; byCategory: { category: string; label: string; open: number }[]; closedOnTimePct: number | null; medianHoursToClose: number | null; closedInPeriod: number };

function ActionsTab() {
  const s = useApiData<Stats>('actions/stats');
  const [cat, setCat] = useState<string>('');
  return (
    <>
      {s.data && (
        <StatGrid columns={3}>
          <Stat value={s.data.bySeverity.critical + s.data.bySeverity.high} label="Urgent" color="var(--red-text)" />
          <Stat value={s.data.overdue} label="Overdue" color="var(--orange-text)" />
          <Stat value={s.data.closedOnTimePct === null ? '—' : `${s.data.closedOnTimePct}%`} label="Closed on time" color="var(--green-text)" />
        </StatGrid>
      )}
      {s.data && s.data.byCategory.length > 0 && (
        <div className="chip-row" role="group" aria-label="Filter by kind">
          <button type="button" className="chip chip--sm" aria-pressed={cat === ''} onClick={() => setCat('')}>All {s.data.open}</button>
          {s.data.byCategory.map((c) => (
            <button key={c.category} type="button" className="chip chip--sm" aria-pressed={cat === c.category} onClick={() => setCat(c.category)}>{c.label} {c.open}</button>
          ))}
        </div>
      )}
      <SavedFilters screen="actions" current={cat ? { category: cat } : null} onApply={(p) => setCat(String(p.category ?? ''))} />
      <ActionQueue query={cat ? `category=${cat}` : ''} />
    </>
  );
}

/** Personal saved filters for a screen: apply with one tap, save the current one by name. */
function SavedFilters({ screen, current, onApply }: { screen: string; current: Record<string, string> | null; onApply: (p: Record<string, unknown>) => void }) {
  const { call } = useApi();
  const f = useApiData<{ id: number; name: string; params: Record<string, unknown> }[]>(`filters?screen=${screen}`);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  return (
    <div className="stack" style={{ gap: 8 }}>
      {(f.data?.length ?? 0) > 0 && (
        <div className="chip-row" role="group" aria-label="Saved filters">
          {f.data!.map((x) => (
            <span key={x.id} className="row" style={{ gap: 2 }}>
              <button type="button" className="chip chip--sm" onClick={() => onApply(x.params)}>★ {x.name}</button>
              <button type="button" className="chip chip--sm" aria-label={`Delete saved filter ${x.name}`} onClick={() => call(`filters/${x.id}`, { method: 'DELETE' }).then(f.reload)}>×</button>
            </span>
          ))}
        </div>
      )}
      {current && !saving && <button type="button" className="chip chip--sm" onClick={() => setSaving(true)}>Save this filter</button>}
      {current && saving && (
        <div className="row" style={{ gap: 8 }}>
          <input className="input" aria-label="Filter name" placeholder="Name, e.g. My deadlines" value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="md" disabled={!name.trim()} onClick={() => call('filters', { method: 'POST', body: { screen, name, params: current } }).then(() => (f.reload(), setSaving(false), setName('')))}>Save</Button>
        </div>
      )}
    </div>
  );
}

type Coverage = {
  method: string;
  verifiedShare: number;
  coverage: { skill: string; verifiedArtists: number; specialists: number; unverifiedClaims: number; demand: number; status: 'covered' | 'thin' | 'gap' | 'no_demand'; reason: string; specialistsElsewhere: { artistId: string; name: string; studioCode: string; level: number }[] }[];
  matrix: { studioCode: string; cells: Record<string, number> }[];
};
const COV: Record<string, [string, Tone]> = { gap: ['Gap', 'red'], thin: ['Thin', 'orange'], covered: ['Covered', 'green'], no_demand: ['No demand', 'neutral'] };

function SkillsTab() {
  const studios = useApiData<{ code: string; name: string }[]>('studios');
  const [studio, setStudio] = useState('');
  const [view, setView] = useState<'gaps' | 'map'>('gaps');
  const c = useApiData<Coverage>(`skills/coverage${studio ? `?studio=${studio}` : ''}`, [studio]);
  const order = { gap: 0, thin: 1, covered: 2, no_demand: 3 };
  const list = (c.data?.coverage ?? []).slice().sort((a, b) => order[a.status] - order[b.status] || b.demand - a.demand);
  const skills = (c.data?.coverage ?? []).filter((x) => x.demand > 0 || x.verifiedArtists > 0).map((x) => x.skill);
  return (
    <>
      <select className="select" aria-label="Studio" value={studio} onChange={(e) => setStudio(e.target.value)}>
        <option value="">All my studios</option>
        {studios.data?.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
      </select>
      <Segmented options={[{ key: 'gaps', label: 'Gaps first' }, { key: 'map', label: 'Studio map' }]} value={view} onChange={setView} />
      {c.error && <Notice>{c.error}</Notice>}
      {c.data && <div className="muted" style={{ fontSize: 13 }}>{c.data.method} {c.data.verifiedShare}% of recorded levels are verified.</div>}
      {studios.data?.some((s) => s.code.startsWith('SIM')) && <SampleBadge>SIMULATED artists and skill levels</SampleBadge>}
      {view === 'gaps' &&
        list.map((x) => (
          <Card key={x.skill} className="stack" style={{ gap: 6, padding: '12px 14px' }}>
            <div className="row row--between">
              <span style={{ fontSize: 17, fontWeight: 700 }}>{x.skill}</span>
              <Tag tone={COV[x.status][1]}>{COV[x.status][0]}</Tag>
            </div>
            <div className="muted" style={{ fontSize: 14 }}>{x.reason}</div>
            {x.specialistsElsewhere.length > 0 && (
              <div style={{ fontSize: 14 }}>
                Can help:{' '}
                {x.specialistsElsewhere.map((s, i) => (
                  <span key={s.artistId}>
                    {i > 0 && ', '}
                    <Link to={paths.artistProfile(s.artistId)} style={{ textDecoration: 'underline' }}>{s.name}</Link> ({s.studioCode}, {s.level}/5)
                  </span>
                ))}
              </div>
            )}
          </Card>
        ))}
      {view === 'map' && c.data && (
        <Card className="heat" style={{ padding: 10 }}>
          <table aria-label="Verified artists (level 3 or more) per skill and studio">
            <thead>
              <tr>
                <th scope="col" style={{ writingMode: 'horizontal-tb', transform: 'none' }}>Studio</th>
                {skills.map((s) => <th key={s} scope="col">{s}</th>)}
              </tr>
            </thead>
            <tbody>
              {c.data.matrix.map((m) => (
                <tr key={m.studioCode}>
                  <th scope="row">{m.studioCode}</th>
                  {skills.map((s) => (
                    <td key={s} data-v={Math.min(3, m.cells[s] ?? 0)} title={`${m.studioCode} · ${s}: ${m.cells[s] ?? 0} verified`}>{m.cells[s] || ''}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Numbers are verified artists (level 3+). Empty = none.</div>
        </Card>
      )}
    </>
  );
}

type Matrix = {
  studios: { studioCode: string; artists: number; counts: Record<string, number>; stations: number; lobbyWaiting: number; consultation: { freeArtists: number; waiting: number; capacity: number; status: string } }[];
  artists: { id: string; name: string; studioCode: string; now: string; nowLabel: string; workload: string; freeHours: number; pendingDesignHours: number; todaySchedule: { start: string; end: string }[] }[];
};
const NOW_TONE: Record<string, Tone> = { available: 'green', tattooing: 'orange', designing: 'blue', consultation: 'blue', break: 'neutral', training: 'neutral', capacity_full: 'red' };
const WORK: Record<string, Tone> = { normal: 'green', approaching: 'orange', overloaded: 'red', intervention: 'red' };
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export function CapacityTab({ studioFilter }: { studioFilter?: string }) {
  const [studio, setStudio] = useState(studioFilter ?? '');
  const m = useApiData<Matrix>(`capacity?days=7${studio ? `&studio=${studio}` : ''}`, [studio]);
  const moves = useApiData<{ note: string; moves: { from: string; fromName: string; toName: string; hours: number; crossStudio: boolean; reason: string }[] }>('capacity/redistribution');
  const shown = (m.data?.artists ?? []).filter((a) => !studio || a.studioCode === studio);
  return (
    <>
      {m.error && <Notice>{m.error}</Notice>}
      {m.data?.artists.some((a) => a.id.startsWith('SIM')) && <SampleBadge>SIMULATED artists and bookings</SampleBadge>}
      {!studio &&
        m.data?.studios.map((s) => (
          <button key={s.studioCode} type="button" className="option" onClick={() => setStudio(s.studioCode)} aria-label={`Show ${s.studioCode}`}>
            <div className="row row--between">
              <span style={{ fontSize: 17, fontWeight: 700 }}>{s.studioCode}</span>
              <Tag tone={s.consultation.status === 'full' ? 'red' : s.consultation.status === 'busy' ? 'orange' : 'green'}>
                {s.consultation.status === 'full' ? 'No consults' : `${s.consultation.capacity} consult slot${s.consultation.capacity === 1 ? '' : 's'}`}
              </Tag>
            </div>
            <div className="muted" style={{ fontSize: 14, marginTop: 6 }}>
              {s.counts.available ?? 0} free · {s.counts.tattooing ?? 0} tattooing · {(s.counts.designing ?? 0) + (s.counts.consultation ?? 0)} designing/consulting · {(s.counts.on_leave ?? 0) + (s.counts.week_off ?? 0)} away · {s.lobbyWaiting} in lobby
            </div>
          </button>
        ))}
      {studio && (
        <>
          {!studioFilter && <button type="button" className="chip chip--sm" onClick={() => setStudio('')}>← All studios</button>}
          {shown.map((a) => (
            <Link key={a.id} to={paths.artistProfile(a.id)} className="card" style={{ display: 'block', padding: '12px 14px' }}>
              <div className="row row--between">
                <span style={{ fontSize: 16, fontWeight: 700 }}>{a.name}</span>
                <Tag tone={NOW_TONE[a.now] ?? 'neutral'}>{a.nowLabel}</Tag>
              </div>
              <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>
                {a.todaySchedule.length ? `Today: ${a.todaySchedule.map((t) => `${time(t.start)}–${time(t.end)}`).join(', ')}` : 'No tattoo booked today'} · {a.freeHours} h free this week
              </div>
              <div style={{ marginTop: 6 }}><Tag tone={WORK[a.workload] ?? 'neutral'}>{a.workload === 'normal' ? 'Workload OK' : a.workload === 'approaching' ? 'Nearly full' : 'Over capacity'}</Tag></div>
            </Link>
          ))}
        </>
      )}
      {moves.data && moves.data.moves.length > 0 && (
        <Card className="stack" style={{ gap: 8 }}>
          <div style={{ fontSize: 17, fontWeight: 700 }}>Suggested moves</div>
          {moves.data.moves.slice(0, 5).map((x) => (
            <div key={x.from} style={{ fontSize: 15 }}>
              {x.hours} h from <strong>{x.fromName}</strong> to <strong>{x.toName}</strong>{x.crossStudio ? ' (cross-studio)' : ''}. <span className="muted">{x.reason}</span>
            </div>
          ))}
          <div className="muted" style={{ fontSize: 13 }}>{moves.data.note}</div>
        </Card>
      )}
    </>
  );
}

type Forecast = {
  method: string;
  dataSources: string[];
  summary: { hiring: string[]; scheduling: string[]; training: string[] };
  highDemandSkills: { skill: string; demand: number; verifiedArtists: number }[];
  studios: { studioCode: string; artists: number; weeklyCapacityHours: number; missingSkills: string[]; forecasts: { horizonDays: number; gapHours: number; kind: string; artistsNeeded: number; reasons: string[] }[] }[];
};
type TrainingSummary = { planned: number; inProgress: number; assessed: number; reviewed: number; improved: number; dueForReview: number; overdue: number };
const KIND: Record<string, [string, Tone]> = { none: ['OK', 'green'], scheduling: ['Reschedule', 'blue'], training: ['Train', 'orange'], hiring: ['Hire', 'red'] };

function PeopleTab() {
  const { me } = useApi();
  const [h, setH] = useState(90);
  const f = useApiData<Forecast>(me?.can.change_config || me?.role === 'cluster_manager' || me?.role === 'artist_manager' || me?.role === 'design_head' ? 'workforce/forecast' : null);
  const t = useApiData<TrainingSummary>('training/summary');
  return (
    <>
      {t.data && (
        <StatGrid columns={3}>
          <Stat value={t.data.planned + t.data.inProgress} label="In training" color="var(--blue-text)" />
          <Stat value={t.data.dueForReview} label="Due for review" color="var(--orange-text)" />
          <Stat value={`${t.data.improved}/${t.data.reviewed}`} label="Improved" color="var(--green-text)" />
        </StatGrid>
      )}
      {f.error && <Notice>{f.error}</Notice>}
      {f.data && (
        <>
          {f.data.dataSources.includes('simulated') && <SampleBadge>SIMULATED demand and roster · a method check, not a staffing plan</SampleBadge>}
          <Segmented options={[{ key: '30', label: '30 d' }, { key: '60', label: '60 d' }, { key: '90', label: '90 d' }, { key: '180', label: '6 mo' }]} value={String(h) as '30'} onChange={(k) => setH(Number(k))} />
          {f.data.highDemandSkills.length > 0 && (
            <div className="muted" style={{ fontSize: 14 }}>Busiest skills: {f.data.highDemandSkills.map((s) => `${s.skill} (${s.demand} requests, ${s.verifiedArtists} verified)`).join(' · ')}</div>
          )}
          {f.data.studios
            .map((s) => ({ s, x: s.forecasts.find((y) => y.horizonDays === h)! }))
            .sort((a, b) => b.x.gapHours - a.x.gapHours)
            .map(({ s, x }) => (
              <Card key={s.studioCode} className="stack" style={{ gap: 6, padding: '12px 14px' }}>
                <div className="row row--between">
                  <span style={{ fontSize: 17, fontWeight: 700 }}>{s.studioCode} · {s.artists} artists</span>
                  <Tag tone={KIND[x.kind][1]}>{x.kind === 'hiring' ? `Hire ~${x.artistsNeeded}` : KIND[x.kind][0]}</Tag>
                </div>
                <div className="muted" style={{ fontSize: 14 }}>{x.reasons.join(' ')}</div>
              </Card>
            ))}
          <div className="muted" style={{ fontSize: 12 }}>{f.data.method}</div>
        </>
      )}
    </>
  );
}

export default function DesignOps() {
  const api = useApi();
  const asked = new URLSearchParams(window.location.search).get('tab') as TabKey | null;
  const [tab, setTab] = useState<TabKey>(asked && tabs.some((t) => t.key === asked) ? asked : 'actions');
  const ready = api.status === 'ready';
  return (
    <PhoneScreen>
      <AppHeader>
        <div className="row" style={{ gap: 6 }}>
          <HeaderTools />
          <RolePill to={paths.leadership}>Design Ops</RolePill>
        </div>
      </AppHeader>
      <ScrollArea withNav>
        <PageTitle title={headings[tab]} sub={ready && api.me ? `${api.me.name} · ${api.me.roleLabel}` : undefined} />
        <div className="stack" style={{ gap: 12 }}>
          {!ready && <Notice>Sign in to see the command centre. It shows only live records from the server, never sample data.</Notice>}
          {ready && tab === 'actions' && <ActionsTab />}
          {ready && tab === 'skills' && <SkillsTab />}
          {ready && tab === 'capacity' && <CapacityTab />}
          {ready && tab === 'people' && <PeopleTab />}
        </div>
      </ScrollArea>
      <BottomNav tabs={tabs} active={tab} onChange={setTab} />
    </PhoneScreen>
  );
}

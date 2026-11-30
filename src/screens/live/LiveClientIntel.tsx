import { Link } from 'react-router-dom';
import { paths } from '../../routes';
import { useApiData } from '../../api/ApiProvider';
import { inr, stageLabel, type DesignDto } from '../../api/types';
import { Card, Notice, PageTitle, SampleBadge, Tag } from '../../components/ui';

type Esc = { designId: string; label: string; status: string };

/** Client risk from deterministic signals. AI mood is added only for approved conversations. */
export function LiveClientIntel() {
  const designs = useApiData<DesignDto[]>('designs?limit=500');
  const esc = useApiData<Esc[]>('escalations?status=open');
  const open = new Map((esc.data ?? []).map((e) => [e.designId, e.label]));
  const active = (designs.data ?? []).filter((d) => !['tattoo_completed', 'aftercare', 'closed', 'cancelled'].includes(d.stage));
  const risk = active
    .map((d) => {
      const signals = [d.sla.status === 'breached' && 'Reply late (2+ working h)', d.overdue && 'Design deadline passed', open.get(d.id), d.sla.status === 'warning' && 'Reply due soon'].filter(Boolean) as string[];
      const level = d.sla.status === 'breached' || open.has(d.id) ? 'high' : d.overdue ? 'medium' : d.sla.status === 'warning' ? 'watch' : 'ok';
      return { d, signals, level };
    })
    .filter((x) => x.level !== 'ok')
    .sort((a, b) => ['high', 'medium', 'watch'].indexOf(a.level) - ['high', 'medium', 'watch'].indexOf(b.level));
  const pct = (n: number) => (active.length ? Math.round((n / active.length) * 100) : 0);
  const counts = { high: risk.filter((r) => r.level === 'high').length, medium: risk.filter((r) => r.level === 'medium').length, watch: risk.filter((r) => r.level === 'watch').length };
  return (
    <>
      <PageTitle title="Clients at risk" sub={`${active.length} active designs in your view`} />
      {active.some((d) => d.dataSource !== 'live') && <SampleBadge>SIMULATED records · test database</SampleBadge>}
      <Notice style={{ fontSize: 14 }}>Risk comes from facts: late replies, missed deadlines and open complaints. AI reading of client mood is off for real chats until the owner approves it.</Notice>
      {designs.error && <Notice>{designs.error}</Notice>}
      <Card size="lg" className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
          <span style={{ fontSize: 44, fontWeight: 700 }}>{pct(active.length - risk.length)}%</span>
          <span className="muted" style={{ fontSize: 17 }}>with no risk signal</span>
        </div>
        <div style={{ display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', gap: 2 }}>
          <div style={{ width: `${pct(active.length - risk.length)}%`, background: 'var(--green-text)' }} />
          <div style={{ width: `${pct(counts.watch)}%`, background: 'var(--text-4)' }} />
          <div style={{ width: `${pct(counts.medium)}%`, background: 'var(--orange-text)' }} />
          <div style={{ width: `${pct(counts.high)}%`, background: 'var(--red-text)' }} />
        </div>
        <div className="muted" style={{ fontSize: 13 }}>High {counts.high} · Medium {counts.medium} · Watch {counts.watch}</div>
      </Card>
      {risk.slice(0, 40).map(({ d, signals, level }) => (
        <Link key={d.id} to={paths.design(d.id)} className="card" style={{ borderRadius: 20, display: 'block' }}>
          <div className="row row--between">
            <span style={{ fontSize: 18, fontWeight: 700 }}>{d.clientName} — {d.category}</span>
            <Tag tone={level === 'high' ? 'red' : level === 'medium' ? 'orange' : 'neutral'}>{stageLabel(level)}</Tag>
          </div>
          <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>{d.id} · {d.studioCode} · {stageLabel(d.stage)}{d.tattooValue !== undefined ? ` · ${inr(d.tattooValue)}` : ''}</div>
          <div style={{ fontSize: 15, marginTop: 8, color: level === 'high' ? 'var(--red-text)' : 'var(--orange-text)' }}>{signals.join(' · ')}</div>
        </Link>
      ))}
    </>
  );
}

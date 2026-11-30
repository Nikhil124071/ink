import { useState } from 'react';
import { Link } from 'react-router-dom';
import { paths } from '../../routes';
import { useApi, useApiData } from '../../api/ApiProvider';
import { inr, stageLabel } from '../../api/types';
import { Button, Notice, SampleBadge, Tag, toneColor } from '../../components/ui';
import { HistoryEngine, RecoveryQueue, RevenueByGroup, TargetCapacity } from './RevenueCentre';

type Totals = { booked: number; received: number; outstanding: number; realised: number; blocked: number; atRisk: number; confirmedAppointments?: number; designs?: number };
type Summary = { dataSources: string[]; definitions: string; totals: Totals; byStudio: (Totals & { studioCode: string })[] };
type Plan = { month: string; hasTargets: boolean; actual: number; forecast: number; remainingWorkingDays: number; runRatePerWorkingDay: number; highestReachable: string | null; targetVersion: { version: number } | null; scenarios: { scenario: string; monthTarget: number; targetToDate: number; gapToDate: number; remaining: number; requiredPerDay: number; forecastReaches: boolean }[] };
type Recovery = { dataSources: string[]; method: string; ageing: { bucket: string; designs: number; outstanding: number }[]; candidates: { designId: string; studioCode: string; clientName: string | null; stage: string; outstanding: number; ageDays: number; probability: number; expectedRecoverable: number; action: string; reason: string; quadrant: string; openAction: { id: number; due: string } | null }[] };

const label = (ds: string[]) => (ds.includes('live') && ds.length === 1 ? null : <SampleBadge>{ds.includes('live') ? 'MIXED LIVE + SIMULATOR records' : 'SIMULATOR records · Zoho simulator payments'}</SampleBadge>);

function Kpi({ value, label: l, color }: { value: string; label: string; color?: string }) {
  return (
    <div className="stat" style={{ borderRadius: 20, padding: 18 }}>
      <div className="stat__value" style={{ color, fontSize: 30 }}>{value}</div>
      <div className="stat__label" style={{ fontSize: 15, marginTop: 4 }}>{l}</div>
    </div>
  );
}

/** Leadership → Revenue (ARI), from the registry and the payments ledger. */
export function LiveRevenueView() {
  const { call } = useApi();
  const sum = useApiData<Summary>('revenue/summary');
  const plan = useApiData<Plan>('targets');
  const rec = useApiData<Recovery>('revenue/recovery?limit=12');
  const [err, setErr] = useState<string | null>(null);
  const t = sum.data?.totals;
  return (
    <div className="stack" style={{ gap: 20 }}>
      {sum.data && label(sum.data.dataSources)}
      {(sum.error || plan.error || rec.error || err) && <Notice>{sum.error ?? plan.error ?? rec.error ?? err}</Notice>}
      {t && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 40%), 1fr))', gap: 12 }}>
          <Kpi value={inr(t.booked)} label="Business booked" />
          <Kpi value={inr(t.received)} label="Collected (advance + balance)" color={toneColor.green} />
          <Kpi value={inr(t.outstanding)} label="Balance outstanding" />
          <Kpi value={inr(t.blocked)} label="Blocked in pending designs" color={toneColor.orange} />
          <Kpi value={inr(t.atRisk)} label="At risk" color={toneColor.red} />
          <Kpi value={inr(t.confirmedAppointments ?? 0)} label="Confirmed appointments ahead" />
        </div>
      )}
      {sum.data && <div className="fine-print">{sum.data.definitions}</div>}

      {plan.data && (
        <section className="panel">
          <h2 className="section-title">Target plan · {plan.data.month}{plan.data.targetVersion ? ` · version ${plan.data.targetVersion.version}` : ''}</h2>
          {!plan.data.hasTargets ? (
            <Notice>No day-wise targets imported for this month yet.</Notice>
          ) : (
            <>
              <div className="muted" style={{ fontSize: 15 }}>
                Collected {inr(plan.data.actual)} · forecast {inr(plan.data.forecast)} · {plan.data.remainingWorkingDays} working days left · run rate {inr(plan.data.runRatePerWorkingDay)}/day
                {plan.data.highestReachable ? ` · on track for ${plan.data.highestReachable}` : ' · below M1 on current pace'}
              </div>
              {plan.data.scenarios.map((s) => {
                const pct = Math.min(100, Math.round((plan.data!.actual / Math.max(1, s.monthTarget)) * 100));
                return (
                  <div key={s.scenario}>
                    <div className="row row--between" style={{ fontSize: 15 }}>
                      <span><strong>{s.scenario}</strong> · {inr(s.monthTarget)}</span>
                      <span className="muted">
                        {s.gapToDate > 0 ? `${inr(s.gapToDate)} behind to date` : 'Ahead to date'}
                        {plan.data!.remainingWorkingDays > 0 ? ` · need ${inr(s.requiredPerDay)}/day` : ' · month ends today'}
                      </span>
                    </div>
                    <div className="bar-track"><div className="bar-fill" style={{ width: `${pct}%`, background: s.forecastReaches ? toneColor.green : toneColor.orange }} /></div>
                  </div>
                );
              })}
            </>
          )}
        </section>
      )}

      <TargetCapacity />
      <RevenueByGroup />
      <RecoveryQueue />
      {rec.data && (
        <section className="panel">
          <h2 className="section-title">Recovery pipeline</h2>
          <div className="muted" style={{ fontSize: 14 }}>{rec.data.method}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(120px, 30%), 1fr))', gap: 8 }}>
            {rec.data.ageing.map((a) => (
              <div key={a.bucket} style={{ background: 'var(--surface)', borderRadius: 14, padding: 12 }}>
                <div style={{ fontWeight: 700 }}>{inr(a.outstanding)}</div>
                <div className="muted" style={{ fontSize: 13 }}>{a.bucket} · {a.designs}</div>
              </div>
            ))}
          </div>
          {rec.data.candidates.map((c) => (
            <div key={c.designId} className="list-row">
              <Tag tone={c.quadrant === 'Book now' ? 'green' : c.quadrant === 'Rescue' ? 'red' : c.quadrant === 'Quick win' ? 'blue' : 'neutral'}>{c.quadrant}</Tag>
              <div style={{ flex: 1, minWidth: 200 }}>
                <Link to={paths.design(c.designId)} style={{ fontSize: 16, fontWeight: 600 }}>{c.clientName} · {c.designId}</Link>
                <div className="muted" style={{ fontSize: 14, marginTop: 3 }}>{c.action} — {c.reason} ({stageLabel(c.stage)}, {c.ageDays} days)</div>
              </div>
              <div style={{ textAlign: 'right', fontSize: 14 }}>
                <div><strong>{inr(c.expectedRecoverable)}</strong> of {inr(c.outstanding)}</div>
                {c.openAction ? (
                  <span className="muted">Action due {c.openAction.due}</span>
                ) : (
                  <Button size="md" variant="outline" style={{ height: 36, fontSize: 14 }} onClick={() => call('revenue/recovery', { method: 'POST', body: { designId: c.designId } }).then(rec.reload, (e: Error) => setErr(e.message))}>
                    Start action
                  </Button>
                )}
              </div>
            </div>
          ))}
        </section>
      )}
      <HistoryEngine />
    </div>
  );
}

type Quality = { averageStars: number | null; ratings: number; nps: number | null; npsResponses: number; lowRatings: { designId: string; studioCode: string; category: string; stars: number; comment: string | null; caseStatus: string | null }[] };

/** Leadership → Quality & NPS (confidential). */
export function LiveQualityView() {
  const q = useApiData<Quality>('quality/summary');
  if (q.error) return <Notice>{q.error}</Notice>;
  if (!q.data) return <div className="muted">Loading…</div>;
  const x = q.data;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <Notice style={{ padding: '12px 16px' }}>Confidential · Cluster Manager and above. Star ratings and NPS are measured separately.</Notice>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 40%), 1fr))', gap: 12 }}>
        <Kpi value={x.averageStars === null ? '—' : String(x.averageStars)} label={`Average stars (${x.ratings})`} />
        <Kpi value={x.nps === null ? '—' : `${x.nps > 0 ? '+' : ''}${x.nps}`} label={`NPS (${x.npsResponses} answers)`} color={x.nps !== null && x.nps >= 50 ? toneColor.green : undefined} />
        <Kpi value={String(x.lowRatings.length)} label="Low ratings to review" color={x.lowRatings.length ? toneColor.red : undefined} />
      </div>
      {x.ratings + x.npsResponses === 0 && <div className="muted">No ratings recorded yet. They arrive from client approval links after approval.</div>}
      {x.lowRatings.length > 0 && (
        <section className="panel" style={{ gap: 0 }}>
          <h2 className="section-title" style={{ marginBottom: 10 }}>Low ratings · corrective cases</h2>
          {x.lowRatings.map((r) => (
            <div key={r.designId} className="list-row">
              <span style={{ fontSize: 20, fontWeight: 700, color: toneColor.red, width: 50 }}>{r.stars}★</span>
              <div style={{ flex: 1, minWidth: 200 }}>
                <Link to={paths.design(r.designId)} style={{ fontWeight: 600 }}>{r.designId} · {r.category} · {r.studioCode}</Link>
                {r.comment && <div className="muted" style={{ fontSize: 14 }}>“{r.comment}”</div>}
              </div>
              <Tag tone={r.caseStatus === 'resolved' ? 'green' : 'orange'}>{r.caseStatus ? stageLabel(r.caseStatus) : 'No case'}</Tag>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

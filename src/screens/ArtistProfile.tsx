/**
 * Artist profile (R4): verified skill map, explained scorecard, capacity signal and training.
 * Managers can validate skills (with evidence), correct records and assign training.
 */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useApi, useApiData } from '../api/ApiProvider';
import { AppHeader, Button, Card, Notice, PageTitle, PhoneScreen, RolePill, SampleBadge, ScrollArea, Tag, type Tone } from '../components/ui';
import { paths } from '../routes';

type Profile = {
  artist: { id: string; name: string; studioCode: string; level: string; crossStudio: boolean };
  windowDays: number;
  skills: { skill: string; level: number; verified: boolean; evidence: string | null; experienceYears: number | null; trainingNeeded: boolean; validatedBy: string | null }[];
  scorecard: { lines: { metric: string; value: number | null; unit: string; explanation: string }[]; sampleWarning: string | null; designsAssigned: number; designsCompleted: number; activeDesigns: number; excludedRecords: number };
  corrections: { design_id: string; metric: string; reason: string; by: string | null }[];
  capacity: { level: string; utilisation: number; reasons: string[]; now: string | null; freeHoursNext7: number | null; pendingDesignHours: number; note: string };
  training: { id: number; topic: string; status: string; targetDate: string | null; trainer: string | null; effectiveness: string | null; reason: string | null }[];
  trainingRecommendations: { topic: string; skill?: string; reason: string; evidence: string }[];
};
const CAP: Record<string, [string, Tone]> = { normal: ['Workload OK', 'green'], approaching: ['Nearly full', 'orange'], overloaded: ['Over capacity', 'red'], intervention: ['Needs action', 'red'] };

function SkillMap({ p }: { p: Profile }) {
  if (!p.skills.length) return <div className="muted">No skills recorded yet.</div>;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {p.skills.map((s) => (
        <div key={s.skill} className="skill-row">
          <span style={{ fontWeight: 600 }}>{s.skill}</span>
          <div className="skill-pips" role="img" aria-label={`${s.skill}: level ${s.level} of 5, ${s.verified ? 'verified' : 'not verified'}`}>
            {[1, 2, 3, 4, 5].map((i) => (
              <span key={i} data-on={i <= s.level ? (s.verified ? 'verified' : 'unverified') : undefined} />
            ))}
          </div>
          <span style={{ fontSize: 13 }} className="muted">
            {s.verified ? `${s.level}/5 ✓` : `${s.level}/5 unverified`}
            {s.trainingNeeded ? ' · training' : ''}
          </span>
        </div>
      ))}
      <div className="muted" style={{ fontSize: 12 }}>Green = verified by an artistry leader with evidence. Striped = recorded but not verified; never counted.</div>
    </div>
  );
}

function ValidateSkill({ id, catalog, onDone }: { id: string; catalog: string[]; onDone: () => void }) {
  const { call } = useApi();
  const [skill, setSkill] = useState(catalog[0] ?? '');
  const [level, setLevel] = useState(3);
  const [evidence, setEvidence] = useState('');
  const [training, setTraining] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = () =>
    call(`artists/${id}/skills`, { method: 'PUT', body: { skills: { [skill]: level }, evidence, trainingNeeded: training ? [skill] : [] } }).then(
      () => (setEvidence(''), setErr(null), onDone()),
      (e: Error) => setErr(e.message),
    );
  return (
    <div className="stack" style={{ gap: 8 }}>
      <select className="select" aria-label="Skill" value={skill} onChange={(e) => setSkill(e.target.value)}>
        {catalog.map((c) => <option key={c}>{c}</option>)}
      </select>
      <select className="select" aria-label="Level" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
        {[1, 2, 3, 4, 5].map((l) => <option key={l} value={l}>Level {l}</option>)}
        <option value={0}>Remove skill</option>
      </select>
      <input className="input" aria-label="Evidence" placeholder="Evidence, e.g. 8 approved designs, portfolio review" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
      <label className="row" style={{ gap: 8, fontSize: 15 }}>
        <input type="checkbox" checked={training} onChange={(e) => setTraining(e.target.checked)} /> Needs training in this skill
      </label>
      {err && <Notice>{err}</Notice>}
      <Button size="md" disabled={level > 0 && evidence.trim().length < 10} onClick={save}>Save verified level</Button>
    </div>
  );
}

function AssignTraining({ id, recs, onDone }: { id: string; recs: Profile['trainingRecommendations']; onDone: () => void }) {
  const { call } = useApi();
  const [pick, setPick] = useState(0);
  const [objectives, setObjectives] = useState('');
  const [date, setDate] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const r = recs[pick];
  if (!r) return <div className="muted">No evidence-based training recommendation right now.</div>;
  const save = () =>
    call('training', { method: 'POST', body: { artistId: id, topic: r.topic, skill: r.skill, reason: `${r.reason} Evidence: ${r.evidence}`, objectives, targetDate: date } }).then(
      () => (setObjectives(''), setErr(null), onDone()),
      (e: Error) => setErr(e.message),
    );
  return (
    <div className="stack" style={{ gap: 8 }}>
      {recs.map((x, i) => (
        <button key={x.topic} type="button" className="option" aria-pressed={pick === i} onClick={() => setPick(i)}>
          <div style={{ fontWeight: 700 }}>{x.topic}</div>
          <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>{x.reason} ({x.evidence})</div>
        </button>
      ))}
      <input className="input" aria-label="Objectives" placeholder="Learning objectives" value={objectives} onChange={(e) => setObjectives(e.target.value)} />
      <input className="input" aria-label="Target date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      {err && <Notice>{err}</Notice>}
      <Button size="md" disabled={objectives.trim().length < 10 || !date} onClick={save}>Assign training</Button>
    </div>
  );
}

export default function ArtistProfile() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const api = useApi();
  const p = useApiData<Profile>(`artists/${encodeURIComponent(id)}/profile`, [id]);
  const catalog = useApiData<{ skill: string; active: boolean }[]>('skills/catalog');
  const [panel, setPanel] = useState<'skill' | 'training' | null>(null);
  const manager = !!api.me && api.me.role !== 'artist';
  const d = p.data;
  return (
    <PhoneScreen>
      <AppHeader>
        <RolePill to={paths.ops}>Artist profile</RolePill>
      </AppHeader>
      <ScrollArea>
        <button type="button" className="chip chip--sm" onClick={() => nav(-1)} style={{ marginBottom: 10 }}>← Back</button>
        {api.status !== 'ready' && <Notice>Sign in to see artist profiles.</Notice>}
        {p.error && <Notice>{p.error}</Notice>}
        {d && (
          <div className="stack" style={{ gap: 12 }}>
            <PageTitle title={d.artist.name} sub={`${d.artist.studioCode} · ${d.artist.level}${d.artist.crossStudio ? ' · cross-studio' : ''} · last ${d.windowDays} days`} />
            {d.artist.id.startsWith('SIM') && <SampleBadge>SIMULATED artist</SampleBadge>}

            <Card className="stack" style={{ gap: 8 }}>
              <div className="row row--between">
                <span style={{ fontSize: 17, fontWeight: 700 }}>Capacity</span>
                <Tag tone={CAP[d.capacity.level][1]}>{CAP[d.capacity.level][0]}</Tag>
              </div>
              <div style={{ fontSize: 15 }}>{d.capacity.reasons.join(' ')}</div>
              <div className="muted" style={{ fontSize: 13 }}>{d.capacity.pendingDesignHours} h of designs pending · {d.capacity.freeHoursNext7 ?? '—'} h free in 7 days. {d.capacity.note}</div>
            </Card>

            <Card className="stack" style={{ gap: 10 }}>
              <div className="row row--between">
                <span style={{ fontSize: 17, fontWeight: 700 }}>Skills</span>
                {manager && <Button variant="small" onClick={() => setPanel(panel === 'skill' ? null : 'skill')}>{panel === 'skill' ? 'Close' : 'Verify a skill'}</Button>}
              </div>
              <SkillMap p={d} />
              {panel === 'skill' && <ValidateSkill id={d.artist.id} catalog={(catalog.data ?? []).filter((c) => c.active).map((c) => c.skill)} onDone={() => (p.reload(), setPanel(null))} />}
            </Card>

            <Card className="stack" style={{ gap: 10 }}>
              <span style={{ fontSize: 17, fontWeight: 700 }}>Scorecard</span>
              {d.scorecard.sampleWarning && <div style={{ fontSize: 14, color: 'var(--warn-text)' }}>{d.scorecard.sampleWarning}</div>}
              <div className="muted" style={{ fontSize: 14 }}>{d.scorecard.designsAssigned} assigned · {d.scorecard.designsCompleted} completed · {d.scorecard.activeDesigns} active{d.scorecard.excludedRecords ? ` · ${d.scorecard.excludedRecords} record(s) corrected by a manager` : ''}</div>
              {d.scorecard.lines.map((l) => (
                <div key={l.metric} className="stack" style={{ gap: 2 }}>
                  <div className="row row--between">
                    <span style={{ fontSize: 15, fontWeight: 600 }}>{l.metric}</span>
                    <span style={{ fontSize: 17, fontWeight: 700 }}>{l.value === null ? '—' : `${l.value}${l.unit === '%' ? '%' : l.unit ? ` ${l.unit}` : ''}`}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 13 }}>{l.explanation}</div>
                </div>
              ))}
            </Card>

            <Card className="stack" style={{ gap: 10 }}>
              <div className="row row--between">
                <span style={{ fontSize: 17, fontWeight: 700 }}>Training</span>
                {manager && <Button variant="small" onClick={() => setPanel(panel === 'training' ? null : 'training')}>{panel === 'training' ? 'Close' : 'Assign'}</Button>}
              </div>
              {d.training.length === 0 && <div className="muted">No training assigned.</div>}
              {d.training.map((t) => (
                <div key={t.id} style={{ fontSize: 15 }}>
                  <strong>{t.topic}</strong> · {t.status.replace('_', ' ')}{t.targetDate ? ` · by ${t.targetDate}` : ''}{t.trainer ? ` · with ${t.trainer}` : ''}
                  {t.effectiveness && <div className="muted" style={{ fontSize: 13 }}>{t.effectiveness}</div>}
                </div>
              ))}
              {panel === 'training' && <AssignTraining id={d.artist.id} recs={d.trainingRecommendations} onDone={() => (p.reload(), setPanel(null))} />}
            </Card>
          </div>
        )}
      </ScrollArea>
    </PhoneScreen>
  );
}

import { useState } from 'react';
import { useApi } from '../api/ApiProvider';
import { LiveClientIntel } from './live/LiveClientIntel';
import { paths } from '../routes';
import { AppHeader, ButtonLink, Card, ConfirmButton, PageTitle, PhoneScreen, RolePill, ScrollArea, toneColor, type Tone } from '../components/ui';
import { BackIcon } from '../components/icons';

const moodSplit = [
  { label: 'Happy', pct: 62, color: 'var(--green-text)' },
  { label: 'Satisfied', pct: 20, color: '#A7E8BD' },
  { label: 'Neutral', pct: 6, color: 'var(--text-4)' },
  { label: 'Frustrated', pct: 9, color: 'var(--orange-text)' },
  { label: 'Critical', pct: 3, color: 'var(--red-text)' },
];

const clients: { name: string; meta: string; score: number; tone: Tone; signal: string }[] = [
  { name: 'Aarav — Shiva', meta: 'HVT · ₹95,000 · Indiranagar', score: 34, tone: 'red', signal: '3 follow-ups unanswered · refund words used' },
  { name: 'Pooja — Script', meta: '₹18,000 · Koramangala', score: 48, tone: 'red', signal: '4th change asked · “still not right”' },
  { name: 'Kabir — Mandala', meta: 'HVT · ₹70,000 · Pune', score: 61, tone: 'orange', signal: 'Deadline missed once · replies getting short' },
  { name: 'Sneha — Phoenix', meta: '₹32,000 · HSR Layout', score: 66, tone: 'orange', signal: 'No reply from client in 3 days' },
];

const trend: { d: string; v: number; tone: Tone }[] = [
  { d: 'Mon', v: 78, tone: 'green' },
  { d: 'Tue', v: 74, tone: 'green' },
  { d: 'Wed', v: 66, tone: 'orange' },
  { d: 'Thu', v: 58, tone: 'orange' },
  { d: 'Fri', v: 45, tone: 'red' },
  { d: 'Sat', v: 34, tone: 'red' },
];

const reasons = [
  'Asked for an update 3 times with no human reply',
  'Promised date of Thursday was missed',
  'Unhappy with the second change',
  'Wrote “thinking of asking for my advance back”',
];

function ClientList({ onOpen }: { onOpen: () => void }) {
  return (
    <>
      <PageTitle title="How clients feel" sub="AI reads every chat message · Bengaluru cluster" sample />

      <Card size="lg" className="stack" style={{ padding: 18, gap: 14 }}>
        <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
          <span style={{ fontSize: 44, fontWeight: 700 }}>84</span>
          <span className="muted" style={{ fontSize: 17 }}>/ 100 happiness</span>
        </div>
        <div role="img" aria-label="Client mood split" style={{ display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', gap: 2 }}>
          {moodSplit.map((m) => (
            <div key={m.label} style={{ width: `${m.pct}%`, background: m.color }} />
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6, fontSize: 13, color: 'var(--text-2)' }}>
          {moodSplit.map((m, i) => (
            <span key={m.label} style={i >= 3 ? { color: m.color } : undefined}>
              {m.label} {m.pct}%
            </span>
          ))}
        </div>
      </Card>

      <h2 className="section-title" style={{ marginTop: 4 }}>12 clients at risk</h2>
      {clients.map((c) => (
        <button key={c.name} type="button" onClick={onOpen} className="option" style={{ padding: '14px 16px', borderRadius: 20, borderWidth: 1 }}>
          <div className="row row--between">
            <span style={{ fontSize: 18, fontWeight: 700 }}>{c.name}</span>
            <span style={{ fontSize: 20, fontWeight: 700, color: toneColor[c.tone] }}>{c.score}</span>
          </div>
          <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>{c.meta}</div>
          <div style={{ fontSize: 15, color: toneColor[c.tone], marginTop: 8, fontWeight: 500 }}>{c.signal}</div>
        </button>
      ))}
      <div className="fine-print">Scores are AI estimates for early warning. A person reviews before any action.</div>
    </>
  );
}

function ClientDetail({ onBack }: { onBack: () => void }) {
  const [owned, setOwned] = useState(false);
  const riskBox = { background: 'var(--red-bg)', borderRadius: 18, padding: 14 };
  return (
    <>
      <button
        type="button"
        onClick={onBack}
        className="role-pill"
        style={{ alignSelf: 'flex-start', height: 40, padding: '0 14px 0 8px', background: 'transparent', color: 'var(--text)', fontSize: 15, gap: 4 }}
      >
        <BackIcon size={18} />
        All clients
      </button>
      <div>
        <h1 style={{ fontSize: 28, fontWeight: 700 }}>Aarav — Shiva</h1>
        <div className="muted" style={{ marginTop: 6, fontSize: 15 }}>HVT · ₹95,000 · Vikram · Indiranagar</div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        <div style={riskBox}>
          <div style={{ fontSize: 30, fontWeight: 700, color: 'var(--red-text)' }}>34</div>
          <div style={{ fontSize: 14, color: 'var(--red-soft)' }}>Happiness, was 78</div>
        </div>
        <div style={riskBox}>
          <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--red-text)', paddingTop: 6 }}>High</div>
          <div style={{ fontSize: 14, color: 'var(--red-soft)', marginTop: 4 }}>Refund warning</div>
        </div>
      </div>

      <Card size="lg" style={{ borderRadius: 20 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-2)', marginBottom: 12 }}>Mood over 6 days</div>
        <div role="img" aria-label="Happiness fell from 78 on Monday to 34 on Saturday" style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 90 }}>
          {trend.map((t) => (
            <div key={t.d} className="stack" style={{ flex: 1, alignItems: 'center', gap: 6, height: '100%', justifyContent: 'flex-end' }}>
              <div style={{ width: '100%', borderRadius: 6, height: `${t.v}%`, background: toneColor[t.tone] }} />
              <span style={{ fontSize: 12, color: 'var(--text-4)' }}>{t.d}</span>
            </div>
          ))}
        </div>
      </Card>

      <Card size="lg" className="stack" style={{ gap: 10, borderRadius: 20 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-2)' }}>Why AI is worried</div>
        {reasons.map((r) => (
          <div key={r} className="row" style={{ gap: 10, fontSize: 15, lineHeight: 1.4, alignItems: 'flex-start' }}>
            <span className="dot" style={{ width: 8, height: 8, background: 'var(--red-text)', marginTop: 7 }} />
            {r}
          </div>
        ))}
      </Card>

      <div style={{ background: 'var(--surface)', borderRadius: 20, padding: 16, fontSize: 16, lineHeight: 1.45 }}>
        <span style={{ fontWeight: 700 }}>AI suggests:</span> Studio Manager calls Aarav today. Senior artist reviews version 2 before it is sent.
      </div>
      <ConfirmButton done={owned} onClick={() => setOwned(true)} label="Assign to Studio Manager" doneLabel="Assigned · due today 8 PM" />
      <ButtonLink to={paths.chat} variant="outline" size="md">Read the chat</ButtonLink>
    </>
  );
}

export default function ClientIntel() {
  const [detail, setDetail] = useState(false);
  const live = useApi().status === 'ready';
  return (
    <PhoneScreen>
      <AppHeader>
        <RolePill to={paths.leadership}>Cluster Manager</RolePill>
      </AppHeader>
      <ScrollArea>{live ? <LiveClientIntel /> : detail ? <ClientDetail onBack={() => setDetail(false)} /> : <ClientList onOpen={() => setDetail(true)} />}</ScrollArea>
    </PhoneScreen>
  );
}

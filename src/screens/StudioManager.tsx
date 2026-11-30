import { useState } from 'react';
import { useApi } from '../api/ApiProvider';
import { LiveAssign } from './StudioAssignLive';
import { LiveAlertsTab, LiveStudioTab } from './live/LiveOps';
import { ActionQueue } from '../components/ActionQueue';
import { ConnectGoogleChat } from '../components/ConnectGoogleChat';
import { createSpace, type ChatSpace } from '../google/chatApi';
import { isAuthError, useGoogleChat } from '../google/GoogleChatProvider';
import { paths } from '../routes';
import { HeaderTools } from '../components/HeaderTools';
import {
  AppHeader,
  BottomNav,
  ButtonLink,
  Button,
  Card,
  PageTitle,
  PhoneScreen,
  RolePill,
  ScrollArea,
  Stat,
  StatGrid,
  Tag,
  toneColor,
  type Tone,
} from '../components/ui';

type TabKey = 'live' | 'assign' | 'alerts';
const tabs: { key: TabKey; label: string }[] = [
  { key: 'live', label: 'Live studio' },
  { key: 'assign', label: 'Assign' },
  { key: 'alerts', label: 'Alerts · 2' },
];
const headings: Record<TabKey, string> = {
  live: 'Who is free now',
  assign: 'Assign a design',
  alerts: 'Needs you now',
};

const artists: { initial: string; name: string; sub: string; state: string; tone: Tone }[] = [
  { initial: 'V', name: 'Vikram', sub: 'Tattoo · Priya · ends ~3:30 PM', state: 'On tattoo', tone: 'orange' },
  { initial: 'A', name: 'Arjun', sub: '2 designs pending · none late', state: 'Free', tone: 'green' },
  { initial: 'R', name: 'Riya', sub: 'Designing Kabir mandala', state: 'Designing', tone: 'blue' },
  { initial: 'M', name: 'Manoj', sub: 'Free for walk-in or consult', state: 'Free', tone: 'green' },
  { initial: 'T', name: 'Tara', sub: 'Tattoo · Sameer · ends ~6 PM', state: 'On tattoo', tone: 'orange' },
  { initial: 'K', name: 'Karan', sub: 'Weekly off · back Sunday', state: 'Off', tone: 'neutral' },
];

const recs = [
  { name: 'Vikram', match: '98%', sub: 'Bengaluru · 12 hrs free · ready in 2 days · Japanese expert' },
  { name: 'Sana', match: '94%', sub: 'Hyderabad · remote design · 10 hrs · 3 days' },
  { name: 'Arjun', match: '87%', sub: 'Bengaluru · 6 hrs free · 4 days' },
];

const alerts: { tag: string; tone: Tone; time: string; title: string; why: string; fix: string }[] = [
  {
    tag: 'Refund risk',
    tone: 'red',
    time: '2 h 20 m',
    title: 'Aarav — Shiva · ₹95,000',
    why: '3 follow-ups unanswered. Client unhappy with the second change.',
    fix: 'call Aarav now and ask a senior artist to review.',
  },
  {
    tag: 'Overloaded',
    tone: 'orange',
    time: 'Today',
    title: 'Vikram has 9 designs',
    why: '2 tattoos this week. 3 designs will miss their deadline.',
    fix: 'move Kabir mandala to Arjun (91% match).',
  },
];

function LiveTab() {
  return (
    <>
      <StatGrid columns={3}>
        <Stat value="3" label="Free now" color="var(--green-text)" />
        <Stat value="4" label="On tattoo" color="var(--orange-text)" />
        <Stat value="2" label="Off / leave" color="var(--text-4)" />
      </StatGrid>
      {artists.map((a) => (
        <Card key={a.name} className="row" style={{ padding: '12px 14px' }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              background: 'var(--surface-3)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: 16,
              position: 'relative',
              flexShrink: 0,
            }}
          >
            {a.initial}
            <span
              style={{
                position: 'absolute',
                right: 0,
                bottom: 0,
                width: 12,
                height: 12,
                borderRadius: '50%',
                border: '2px solid var(--bg)',
                background: toneColor[a.tone],
              }}
            />
          </div>
          <div className="grow">
            <div style={{ fontSize: 17, fontWeight: 600 }}>{a.name}</div>
            <div className="muted" style={{ fontSize: 14, marginTop: 2 }}>{a.sub}</div>
          </div>
          <span style={{ fontSize: 13, fontWeight: 600, color: toneColor[a.tone], whiteSpace: 'nowrap' }}>{a.state}</span>
        </Card>
      ))}
    </>
  );
}

function AssignTab() {
  const { token, myEmail, disconnect } = useGoogleChat();
  const [rec, setRec] = useState(0);
  const [assigned, setAssigned] = useState(false);
  const [clientEmail, setClientEmail] = useState('');
  const [creating, setCreating] = useState(false);
  const [space, setSpace] = useState<ChatSpace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = recs[rec].name;

  const assign = async () => {
    setError(null);
    if (!token) return setAssigned(true);
    setCreating(true);
    try {
      const emails = clientEmail.trim() ? [clientEmail.trim()] : [];
      setSpace(await createSpace(token, 'Nisha — Koi sleeve', emails, myEmail));
      setAssigned(true);
    } catch (e) {
      if (isAuthError(e)) disconnect();
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <Card size="lg" style={{ borderRadius: 20 }}>
        <div className="row row--between">
          <Tag tone="blue">New from Zoho</Tag>
          <span className="muted" style={{ fontSize: 14 }}>HVT · ₹62,000</span>
        </div>
        <div style={{ fontSize: 20, fontWeight: 700, marginTop: 12 }}>Nisha — Koi sleeve</div>
        <div className="muted" style={{ fontSize: 15, marginTop: 4 }}>Full arm · Japanese style · advance paid ₹15,000</div>
      </Card>
      <div className="muted" style={{ fontSize: 16 }}>AI checked the next 7 days of tattoos, designs, offs and skill.</div>
      {recs.map((r, i) => (
        <button
          key={r.name}
          type="button"
          className="option"
          aria-pressed={rec === i}
          onClick={() => {
            setRec(i);
            setAssigned(false);
            setSpace(null);
          }}
          style={{ background: rec === i ? '#222' : 'transparent' }}
        >
          <div className="row row--between">
            <span style={{ fontSize: 18, fontWeight: 700 }}>{r.name}</span>
            <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--green-text)' }}>{r.match} match</span>
          </div>
          <div className="muted" style={{ fontSize: 14, marginTop: 6 }}>{r.sub}</div>
        </button>
      ))}
      {token && !assigned && (
        <div className="stack" style={{ gap: 8 }}>
          <label htmlFor="client-email" style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-2)' }}>
            Client’s email for the Google Chat space
          </label>
          <input
            id="client-email"
            type="email"
            placeholder="client@example.com (optional)"
            value={clientEmail}
            onChange={(e) => setClientEmail(e.target.value)}
            style={{ height: 48, borderRadius: 14, border: '1px solid var(--border-strong)', background: 'var(--surface)', color: 'var(--text)', padding: '0 14px', fontSize: 16 }}
          />
        </div>
      )}
      <Button onClick={assign} disabled={creating || assigned}>
        {creating ? 'Creating Google Chat space…' : assigned ? `Assigned to ${name}` : `Assign to ${name}`}
      </Button>
      {error && <div style={{ color: 'var(--red-text)', fontSize: 15, lineHeight: 1.45 }}>Google Chat: {error}</div>}
      {assigned && !space && (
        <div className="success-box" style={{ fontSize: 15, lineHeight: 1.5, padding: 14 }}>
          Google Chat space created. Invite sent to Nisha’s email. Welcome message goes out when she joins. Design SLA: 72 hrs.
        </div>
      )}
      {space && (
        <>
          <div className="success-box" style={{ fontSize: 15, lineHeight: 1.5, padding: 14 }}>
            Google Chat space “{space.displayName}” created{clientEmail.trim() ? ` and ${clientEmail.trim()} invited` : ''}. Design SLA: 72 hrs.
          </div>
          <ButtonLink to={paths.liveChat(space.name)} variant="outline" size="md">Open the space</ButtonLink>
        </>
      )}
      {!token && <ConnectGoogleChat compact />}
    </>
  );
}

function AlertsTab() {
  return (
    <>
      {alerts.map((a) => (
        <Card key={a.title} size="lg" className="stack" style={{ gap: 10, borderRadius: 20 }}>
          <div className="row row--between">
            <Tag tone={a.tone}>{a.tag}</Tag>
            <span className="muted" style={{ fontSize: 14 }}>{a.time}</span>
          </div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{a.title}</div>
          <div style={{ fontSize: 15, color: 'var(--text-2)', lineHeight: 1.45 }}>{a.why}</div>
          <div className="muted" style={{ fontSize: 14 }}>AI suggests: {a.fix}</div>
          <ButtonLink to={paths.chat} variant="outline" size="md">Open chat</ButtonLink>
        </Card>
      ))}
    </>
  );
}

export default function StudioManager() {
  const api = useApi();
  const [tab, setTab] = useState<TabKey>('live');
  return (
    <PhoneScreen>
      <AppHeader>
        <div className="row" style={{ gap: 6 }}>
          <HeaderTools />
          <RolePill to={paths.leadership}>Studio Manager</RolePill>
        </div>
      </AppHeader>
      <ScrollArea withNav>
        <PageTitle title={headings[tab]} sub={api.status === 'ready' && api.me ? `${api.me.name} · ${api.me.studios.includes('*') ? 'All studios' : api.me.studios.join(', ')}` : 'Indiranagar studio · Bengaluru'} sample={api.status === 'ready' ? false : tab === 'assign' ? 'SAMPLE request · Assign creates a real Chat space when signed in' : true} />
        <div className="stack" style={{ gap: 12 }}>
          {tab === 'live' && (api.status === 'ready' ? <LiveStudioTab /> : <LiveTab />)}
          {tab === 'assign' && (api.status === 'ready' && api.me?.can.assign ? <LiveAssign /> : <AssignTab />)}
          {tab === 'alerts' &&
            (api.status === 'ready' ? (
              <>
                <ActionQueue />
                <div style={{ fontSize: 17, fontWeight: 700, marginTop: 8 }}>Escalations</div>
                <LiveAlertsTab />
              </>
            ) : (
              <AlertsTab />
            ))}
        </div>
      </ScrollArea>
      <BottomNav tabs={tabs} active={tab} onChange={setTab} />
    </PhoneScreen>
  );
}

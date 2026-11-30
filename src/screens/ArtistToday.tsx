import { useEffect, useState } from 'react';
import { useApi } from '../api/ApiProvider';
import { LiveDesignsTab, liveCounts, useMyDesigns, LiveMeTab, LiveNextActions } from './ArtistDesignsLive';
import { ConnectGoogleChat } from '../components/ConnectGoogleChat';
import { DraftSheet } from '../components/DraftSheet';
import { listUpcomingEvents, type CalEvent } from '../google/calendarApi';
import { enableApiUrl, isApiDisabled } from '../google/googleError';
import { getNames } from '../google/peopleApi';
import { formatWait, useInbox } from '../google/useInbox';
import { isAuthError, useGoogleChat } from '../google/GoogleChatProvider';
import { Link } from 'react-router-dom';
import { paths } from '../routes';
import { HeaderTools } from '../components/HeaderTools';
import {
  AppHeader,
  BottomNav,
  Button,
  Card,
  Dot,
  Notice,
  PageTitle,
  PhoneScreen,
  ScrollArea,
  Stat,
  StatGrid,
  Tag,
  type Tone, SampleBadge, todayLabel } from '../components/ui';
import {
  BellIcon,
  CalendarIcon,
  ChatIcon,
  ClockIcon,
  LotusArt,
  PaletteIcon,
  ShivaArt,
  UserCircleIcon,
} from '../components/icons';

type TabKey = 'today' | 'designs' | 'chats' | 'calendar' | 'me';
const tabs: { key: TabKey; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'designs', label: 'Designs' },
  { key: 'chats', label: 'Chats' },
  { key: 'calendar', label: 'Calendar' },
  { key: 'me', label: 'Me' },
];

const statuses = {
  Available: 'var(--green)',
  'On tattoo': 'var(--orange)',
  Designing: 'var(--blue)',
  'On break': 'var(--text-4)',
} as const;
type Status = keyof typeof statuses;

const drafts = [
  'Hi Aarav, your Shiva design is 70% done. I will share the first look by 7 PM today.',
  'Hi Aarav, quick question: do you want the third eye open or closed in the design?',
  'Hi Aarav, I was on a tattoo. Working on your design now, update in 1 hour.',
];

const designs: { name: string; meta: string; status: string; tone: Tone }[] = [
  { name: 'Aarav — Shiva', meta: 'Upper arm · 8 in · HVT', status: 'Reply now', tone: 'red' },
  { name: 'Meera — Lotus', meta: 'Wrist · 3 in · Express', status: 'Due 5 PM', tone: 'orange' },
  { name: 'Kabir — Mandala', meta: 'Back · 12 in · Big', status: 'Due 7 PM', tone: 'orange' },
  { name: 'Ishita — Script', meta: 'Collarbone · 4 in', status: 'Changes asked', tone: 'blue' },
  { name: 'Dev — Lion portrait', meta: 'Forearm · 7 in', status: 'Approved', tone: 'green' },
];

const chats = [
  { name: 'Aarav · Shiva', last: 'Hi, any update on my design?', time: '2h 20m', dot: 'var(--red)', when: 'var(--red-text)' },
  { name: 'Ishita · Script', last: 'Can the letters be thinner?', time: '35m', dot: 'var(--orange)', when: 'var(--orange-text)' },
  { name: 'Meera · Lotus', last: 'AI: Welcome to your creative journey…', time: '10:02', dot: 'transparent', when: 'var(--text-4)' },
  { name: 'Dev · Lion portrait', last: 'Approved. Thank you!', time: 'Yesterday', dot: 'transparent', when: 'var(--text-4)' },
];

const days = [
  { dow: 'SUN', date: '29', title: 'Tattoo · Rohan', sub: '11 AM – 4 PM · forearm', color: 'var(--orange)' },
  { dow: 'MON', date: '30', title: 'Design time', sub: 'Kabir mandala · 3 hrs kept free', color: 'var(--blue)' },
  { dow: 'TUE', date: '1', title: 'Weekly off', sub: 'No work will be sent to you', color: 'var(--border-button)' },
  { dow: 'WED', date: '2', title: 'Tattoo · Dev', sub: '12 PM – 5 PM · lion portrait', color: 'var(--orange)' },
  { dow: 'THU', date: '3', title: 'Free', sub: 'Open for design and consultation', color: 'var(--green)' },
];

const perf = [
  { value: '38 min', label: 'Average reply' },
  { value: '94%', label: 'Designs on time', color: 'var(--green-text)' },
  { value: '4.8', label: 'Client stars' },
  { value: '1.6', label: 'Changes per design' },
];

function Thumb({ light, children }: { light?: boolean; children: React.ReactNode }) {
  return (
    <div
      style={{
        width: 84,
        height: 104,
        borderRadius: 16,
        background: light ? '#F4F1EC' : 'var(--surface-3)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      {children}
    </div>
  );
}

function TodayTab({ onSendUpdate, sent }: { onSendUpdate: () => void; sent: boolean }) {
  const { needReply } = useInbox();
  const counts = liveCounts(useMyDesigns().data);
  const [status, setLocalStatus] = useState<Status>('Available');
  const api = useApi();
  const [statusErr, setStatusErr] = useState<string | null>(null);
  // Signed in as an artist: the choice is saved, so managers and CES see it on the live board.
  const setStatus = (k: Status) => {
    setLocalStatus(k);
    const artistId = api.status === 'ready' ? api.me?.artistId : null;
    if (!artistId) return;
    const code = { Available: 'available', 'On tattoo': 'tattooing', Designing: 'designing', 'On break': 'break' }[k];
    api
      .call(`artists/${artistId}/status`, { method: 'POST', body: { status: code, minutes: k === 'On break' ? 30 : k === 'Available' ? undefined : 180 } })
      .then(() => setStatusErr(null), (e: Error) => setStatusErr(e.message));
  };
  const [meeraShared, setMeeraShared] = useState(false);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageTitle title="Your work today" sub={todayLabel()} />

      <div className="chip-row" role="group" aria-label="Your status">
        {(Object.keys(statuses) as Status[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={status === k}
            onClick={() => setStatus(k)}
            className="chip"
            style={{
              padding: '0 16px',
              color: 'var(--text)',
              background: status === k ? 'var(--selected)' : 'transparent',
              borderColor: status === k ? statuses[k] : 'var(--border-strong)',
            }}
          >
            <Dot color={statuses[k]} />
            {k}
          </button>
        ))}
      </div>
      {statusErr && <Notice>{statusErr}</Notice>}
      {status === 'On tattoo' && <Notice>Your studio can see you are on a tattoo. Your 2-hour reply timer keeps running, so ask a colleague to cover urgent chats.</Notice>}

      <SampleBadge>
        {counts
          ? `${needReply === null ? '"Need a reply" is sample until you sign in to Google · ' : ''}Designs and appointments from the registry${counts.simulated ? ' (SIMULATED records)' : ''}`
          : needReply === null
            ? 'SAMPLE DATA · counts and cards below'
            : 'SAMPLE DATA · except "Need a reply", which is live'}
      </SampleBadge>
      <StatGrid columns={3}>
        <Stat icon={<ChatIcon size={22} color="var(--red)" />} value={needReply ?? 2} label="Need a reply" color="var(--red)" valueSize={36} />
        <Stat icon={<ClockIcon size={22} color="var(--orange)" />} value={counts?.dueToday ?? 3} label="Due today" color="var(--orange)" valueSize={36} />
        <Stat icon={<PaletteIcon size={22} />} value={counts?.total ?? 8} label="My designs" valueSize={36} />
      </StatGrid>

      <h2 className="section-title" style={{ marginTop: 6 }}>
        What to do next
      </h2>
      {counts ? (
        <LiveNextActions />
      ) : (
          <>

      <Card size="lg" className="stack" style={{ gap: 14 }}>
        <div className="row row--between">
          {sent ? <Tag tone="green" large>Update sent</Tag> : <Tag tone="red" large>Reply overdue</Tag>}
          <span className="muted" style={{ fontSize: 14 }}>HVT · Big design</span>
        </div>
        <div className="row" style={{ gap: 14 }}>
          <Thumb>
            <ShivaArt />
          </Thumb>
          <div className="grow">
            <div style={{ fontSize: 20, fontWeight: 700 }}>Aarav — Shiva tattoo</div>
            <div className="muted" style={{ fontSize: 15, marginTop: 4 }}>Upper arm · 8 inches</div>
            <div style={{ fontSize: 16, marginTop: 6, fontWeight: 500, color: sent ? 'var(--green-text)' : 'var(--red-text)' }}>
              {sent ? 'Client updated just now' : 'Waiting for 2 hrs 20 min'}
            </div>
          </div>
        </div>
        <Button onClick={onSendUpdate}>Send client update</Button>
      </Card>

      <Card size="lg" className="stack" style={{ gap: 14 }}>
        <div className="row row--between">
          <Tag tone="orange" large>Due today · 5 PM</Tag>
          <span className="muted" style={{ fontSize: 14 }}>Express</span>
        </div>
        <div className="row" style={{ gap: 14 }}>
          <Thumb light>
            <LotusArt />
          </Thumb>
          <div className="grow">
            <div style={{ fontSize: 20, fontWeight: 700 }}>Meera — Lotus tattoo</div>
            <div className="muted" style={{ fontSize: 15, marginTop: 4 }}>Wrist · 3 inches</div>
            <div style={{ fontSize: 16, marginTop: 6 }}>{meeraShared ? 'Shared · waiting for approval' : 'First design pending'}</div>
          </div>
        </div>
        <Button variant="outline" onClick={() => setMeeraShared(true)}>
          {meeraShared ? 'Shared with Meera' : 'Share design'}
        </Button>
      </Card>

      <Card size="lg" className="row" style={{ gap: 14 }}>
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            background: 'var(--green-bg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <CalendarIcon color="var(--green-text)" />
        </div>
        <div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>Next tattoo appointment</div>
          <div className="muted" style={{ fontSize: 15, marginTop: 3 }}>Tomorrow · 11 AM – 4 PM · Rohan, forearm</div>
        </div>
      </Card>
          </>
        )}
    </div>
  );
}

function DesignsTab() {
  return (
    <div className="stack" style={{ gap: 12 }}>
      <PageTitle title="My designs" sample />
      <div className="muted" style={{ fontSize: 16 }}>Most urgent first. Tap to open.</div>
      {designs.map((d) => (
        <Card key={d.name} className="row row--between" style={{ gap: 10 }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>{d.name}</div>
            <div className="muted" style={{ fontSize: 15, marginTop: 3 }}>{d.meta}</div>
          </div>
          <Tag tone={d.tone}>{d.status}</Tag>
        </Card>
      ))}
    </div>
  );
}

function SampleChats() {
  return (
    <>
      {chats.map((c) => (
        <Link key={c.name} to={paths.chat} className="card row">
          <Dot color={c.dot} />
          <div className="grow">
            <div style={{ fontSize: 17, fontWeight: 600 }}>{c.name}</div>
            <div className="muted ellipsis" style={{ fontSize: 15, marginTop: 3 }}>{c.last}</div>
          </div>
          <span style={{ fontSize: 13, color: c.when, whiteSpace: 'nowrap' }}>{c.time}</span>
        </Link>
      ))}
    </>
  );
}

const statusColor = { urgent: 'var(--red)', due: 'var(--orange)', ok: 'transparent' } as const;
const statusText = { urgent: 'var(--red-text)', due: 'var(--orange-text)', ok: 'var(--text-4)' } as const;

function LiveChats() {
  const { token } = useGoogleChat();
  const { items, error } = useInbox();
  const [names, setNames] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    if (!token || !items) return;
    const ids = items.map((i) => i.last?.sender?.name).filter((n): n is string => !!n);
    getNames(token, ids).then(setNames);
  }, [token, items]);

  if (error) return <div style={{ color: 'var(--red-text)', fontSize: 15 }}>{error}</div>;
  if (!items) return <div className="muted">Loading your Google Chat spaces…</div>;
  if (!items.length) return <div className="muted">No Google Chat spaces yet.</div>;
  return (
    <>
      {items.map(({ space, last, status }) => {
        const who = last?.sender?.type === 'BOT' ? 'AI' : last?.sender?.name ? names.get(last.sender.name) : undefined;
        const preview = last ? `${who ? `${who}: ` : ''}${last.text || 'Attachment'}` : 'No messages yet';
        return (
          <Link key={space.name} to={paths.liveChat(space.name)} className="card row">
            <Dot color={statusColor[status]} />
            <div className="grow">
              <div className="ellipsis" style={{ fontSize: 17, fontWeight: 600 }}>{space.displayName || 'Group chat'}</div>
              <div className="muted ellipsis" style={{ fontSize: 15, marginTop: 3 }}>{preview}</div>
            </div>
            <span style={{ fontSize: 13, color: statusText[status], whiteSpace: 'nowrap' }}>
              {last ? formatWait(Math.max(0, Math.round((Date.now() - new Date(last.createTime).getTime()) / 60000))) : ''}
            </span>
          </Link>
        );
      })}
    </>
  );
}

function ChatsTab() {
  const { token, disconnect } = useGoogleChat();
  return (
    <div className="stack" style={{ gap: 12 }}>
      <PageTitle title="Client chats" />
      <div className="muted" style={{ fontSize: 16 }}>
        {token
          ? 'Red = waiting over 2 working hours, orange = waiting for your reply. Studio hours 10:00–21:30, Sundays off.'
          : 'Red dot = reply needed. AI covers you during tattoos.'}
      </div>
      <ConnectGoogleChat />
      {token ? <LiveChats /> : <SampleChats />}
      {token && (
        <Button variant="ghost" onClick={disconnect}>Disconnect Google Chat</Button>
      )}
    </div>
  );
}

function DayRow({ dow, date, title, sub, color }: { dow: string; date: string; title: string; sub: string; color: string }) {
  return (
    <Card className="row" style={{ gap: 14 }}>
      <div style={{ width: 52, textAlign: 'center' }}>
        <div className="muted" style={{ fontSize: 13 }}>{dow}</div>
        <div style={{ fontSize: 24, fontWeight: 700 }}>{date}</div>
      </div>
      <div className="grow">
        <div className="ellipsis" style={{ fontSize: 17, fontWeight: 600 }}>{title}</div>
        <div className="muted ellipsis" style={{ fontSize: 14, marginTop: 2 }}>{sub}</div>
      </div>
      <Dot color={color} size={12} />
    </Card>
  );
}

/** Colour an event the way the design does: tattoo orange, design blue, off grey, else green. */
function eventColor(title: string) {
  const t = title.toLowerCase();
  if (/tattoo|session|appointment/.test(t)) return 'var(--orange)';
  if (/design|drawing|sketch/.test(t)) return 'var(--blue)';
  if (/\boff\b|leave|holiday|vacation|out of office/.test(t)) return 'var(--border-button)';
  return 'var(--green)';
}

function LiveCalendar() {
  const { token, disconnect } = useGoogleChat();
  const [events, setEvents] = useState<CalEvent[] | null>(null);
  const [error, setError] = useState<'disabled' | string | null>(null);

  useEffect(() => {
    if (!token) return;
    listUpcomingEvents(token).then(setEvents, (e) => {
      if (isAuthError(e)) disconnect();
      else setError(isApiDisabled(e) ? 'disabled' : (e as Error).message);
    });
  }, [token, disconnect]);

  if (error === 'disabled')
    return (
      <Notice>
        Google Calendar is switched off for this app.{' '}
        <a href={enableApiUrl('calendar-json.googleapis.com')} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>
          Turn it on here
        </a>{' '}
        (click Enable), then reload this page.
      </Notice>
    );
  if (error) return <div style={{ color: 'var(--red-text)', fontSize: 15 }}>{error}</div>;
  if (!events) return <div className="muted">Loading your calendar…</div>;
  if (!events.length) return <div className="muted">Nothing in your calendar for the next 7 days.</div>;

  const t = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <>
      {events.map((ev) => {
        const start = new Date(ev.start.dateTime ?? `${ev.start.date}T00:00`);
        const title = ev.summary || '(No title)';
        const when = ev.start.dateTime && ev.end.dateTime ? `${t(ev.start.dateTime)} – ${t(ev.end.dateTime)}` : 'All day';
        return (
          <DayRow
            key={ev.id}
            dow={start.toLocaleDateString([], { weekday: 'short' }).toUpperCase()}
            date={String(start.getDate())}
            title={title}
            sub={[when, ev.location].filter(Boolean).join(' · ')}
            color={eventColor(title)}
          />
        );
      })}
    </>
  );
}

function CalendarTab() {
  const { token } = useGoogleChat();
  return (
    <div className="stack" style={{ gap: 12 }}>
      <PageTitle title="My calendar" />
      <div className="muted" style={{ fontSize: 16 }}>
        {token ? 'Next 7 days from your Google Calendar' : 'Next 7 days · design time is kept free for you'}
      </div>
      {token ? <LiveCalendar /> : <SampleBadge />}
      {!token && days.map((d) => <DayRow key={d.dow} {...d} />)}
    </div>
  );
}

function MeTab() {
  return (
    <div className="stack" style={{ gap: 12 }}>
      <PageTitle title="My performance" sample />
      <div className="muted" style={{ fontSize: 16 }}>This month · delays caused by clients or leave are not counted</div>
      <StatGrid columns={2}>
        {perf.map((p) => (
          <Stat key={p.label} value={p.value} label={p.label} color={p.color} valueSize={30} />
        ))}
      </StatGrid>
      <div className="success-box">Great month. Reply a little faster on big designs to reach the top 10 in Bengaluru.</div>
    </div>
  );
}

export default function ArtistToday() {
  const api = useApi();
  const [tab, setTab] = useState<TabKey>('today');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sent, setSent] = useState(false);

  return (
    <PhoneScreen>
      <AppHeader>
        <div className="row" style={{ gap: 6 }}>
          {api.status === 'ready' ? (
            <HeaderTools />
          ) : (
            <Link to={paths.chat} aria-label="Client chats" className="icon-btn">
              <BellIcon />
              <span style={{ position: 'absolute', top: 8, right: 9, width: 9, height: 9, borderRadius: '50%', background: 'var(--red)' }} />
            </Link>
          )}
          <Link to={paths.studio} aria-label="Switch role" className="icon-btn">
            <UserCircleIcon />
          </Link>
        </div>
      </AppHeader>

      <ScrollArea withNav>
        {tab === 'today' && <TodayTab sent={sent} onSendUpdate={() => setSheetOpen(true)} />}
        {tab === 'designs' && (api.status === 'ready' ? <LiveDesignsTab /> : <DesignsTab />)}
        {tab === 'chats' && <ChatsTab />}
        {tab === 'calendar' && <CalendarTab />}
        {tab === 'me' && (api.status === 'ready' ? <LiveMeTab /> : <MeTab />)}
      </ScrollArea>

      {sheetOpen && (
        <DraftSheet
          title="Update for Aarav"
          drafts={drafts}
          onClose={() => setSheetOpen(false)}
          onSend={() => {
            setSheetOpen(false);
            setSent(true);
          }}
        />
      )}

      <BottomNav tabs={tabs} active={tab} onChange={setTab} />
    </PhoneScreen>
  );
}

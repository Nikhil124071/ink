import { useState } from 'react';
import { useApi } from '../api/ApiProvider';
import { LiveAftercareList } from './live/LiveOps';
import { paths } from '../routes';
import { AppHeader, Card, Chip, ConfirmButton, DayBadge, PageTitle, PhoneScreen, RolePill, ScrollArea, toneColor, type Tone } from '../components/ui';

type Stage = 'Day 0' | 'Day 7' | 'Day 45' | 'Day 60';
const filters: ('All' | Stage)[] = ['All', 'Day 0', 'Day 7', 'Day 45', 'Day 60'];

const checkIns: { stage: Stage; name: string; sub: string; state: string; tone: Tone }[] = [
  { stage: 'Day 0', name: 'Aarav — Shiva', sub: 'Aftercare PDF sent to chat · 6:10 PM', state: 'Sent', tone: 'green' },
  { stage: 'Day 7', name: 'Meera — Lotus', sub: 'Replied: healing well', state: 'Fine', tone: 'green' },
  { stage: 'Day 45', name: 'Dev — Lion portrait', sub: 'Healed photo received', state: 'Review photo', tone: 'blue' },
  { stage: 'Day 45', name: 'Ishita — Script', sub: 'Asked for photo · no reply yet', state: 'Waiting', tone: 'neutral' },
  { stage: 'Day 60', name: 'Kabir — Mandala', sub: 'Light patch near shoulder', state: 'Book touch-up', tone: 'orange' },
];

export default function Aftercare() {
  const live = useApi().status === 'ready';
  const [filter, setFilter] = useState<(typeof filters)[number]>('All');
  const [handled, setHandled] = useState(false);
  const rows = checkIns.filter((r) => filter === 'All' || r.stage === filter);

  return (
    <PhoneScreen>
      <AppHeader>
        <RolePill to={paths.studio}>Studio Manager</RolePill>
      </AppHeader>
      <ScrollArea>
        <PageTitle title="Healing check-ins" sub="Day 0, 7, 45 and 60 after each tattoo. You only act on concerns." sample={!live} />
        {live ? (
          <LiveAftercareList />
        ) : (
          <>

        <div className="stack" style={{ background: 'var(--red-bg)', borderRadius: 20, padding: 16, gap: 10 }}>
          <div className="row row--between" style={{ fontSize: 13 }}>
            <span style={{ fontWeight: 700, color: 'var(--red-text)' }}>NEEDS A PERSON</span>
            <span style={{ color: 'var(--red-soft)' }}>Day 7</span>
          </div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>Rohan — Forearm wolf</div>
          <div style={{ fontSize: 15, lineHeight: 1.45, color: '#F5D0CA' }}>
            Sent a photo and said it is still red and itchy. AI does not judge healing. Please check.
          </div>
          <ConfirmButton
            size="md"
            done={handled}
            onClick={() => setHandled(true)}
            label="Send to artist and call client"
            doneLabel="Artist and manager told · call booked"
          />
        </div>

        <div className="row" style={{ gap: 8, overflowX: 'auto' }} role="group" aria-label="Filter by stage">
          {filters.map((f) => (
            <Chip key={f} small selected={filter === f} onClick={() => setFilter(f)}>{f}</Chip>
          ))}
        </div>

        {rows.map((r) => (
          <Card key={r.name} className="row">
            <DayBadge day={r.stage.replace('Day ', '')} tone={r.tone} />
            <div className="grow">
              <div style={{ fontSize: 17, fontWeight: 600 }}>{r.name}</div>
              <div className="muted" style={{ fontSize: 14, marginTop: 3 }}>{r.sub}</div>
            </div>
            <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', color: r.tone === 'neutral' ? 'var(--text-2)' : toneColor[r.tone] }}>
              {r.state}
            </span>
          </Card>
        ))}
          </>
        )}
        <div className="fine-print">
          Day 0 aftercare PDF goes to the client chat when the deal is Closed Won. Day 45 asks for a healed photo. Day 60 offers a touch-up.
        </div>
      </ScrollArea>
    </PhoneScreen>
  );
}

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { paths } from '../routes';
import { AiBadge, Button, Notice, PhoneScreen, ScrollArea, Tag, type Tone } from '../components/ui';
import { BackIcon, FileIcon, MicIcon, ShivaArt, StarIcon } from '../components/icons';

type Stage = 'ask' | 'changes' | 'approved' | 'done';

const moods: Record<Stage, [string, Tone]> = {
  ask: ['Frustration rising', 'red'],
  changes: ['Calmer · watch', 'orange'],
  approved: ['Happy', 'green'],
  done: ['Happy', 'green'],
};

function IncomingMessage({ author, ai, children }: { author: ReactNode; ai?: boolean; children: ReactNode }) {
  return (
    <div className="stack" style={{ gap: 4, maxWidth: '88%' }}>
      <div className="muted row" style={{ fontSize: 13, gap: 6 }}>
        {ai && <AiBadge />}
        {author}
      </div>
      {children}
    </div>
  );
}

function Bubble({ children }: { children: ReactNode }) {
  return (
    <div style={{ background: 'var(--surface-2)', borderRadius: '4px 18px 18px 18px', padding: '12px 14px', fontSize: 16, lineHeight: 1.45 }}>
      {children}
    </div>
  );
}

function OutgoingBubble({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        alignSelf: 'flex-end',
        maxWidth: '82%',
        background: 'var(--chat-blue)',
        borderRadius: '18px 4px 18px 18px',
        padding: '12px 14px',
        fontSize: 16,
        lineHeight: 1.45,
      }}
    >
      {children}
    </div>
  );
}

function SystemLine({ color = 'var(--text-4)', children }: { color?: string; children: ReactNode }) {
  return <div style={{ alignSelf: 'center', fontSize: 13, color, textAlign: 'center', lineHeight: 1.5 }}>{children}</div>;
}

function DecisionBox({ children }: { children: ReactNode }) {
  return (
    <div className="stack" style={{ border: '1px solid var(--border-strong)', borderRadius: 18, padding: 14, gap: 10 }}>
      {children}
    </div>
  );
}

export default function ClientChat() {
  const [stage, setStage] = useState<Stage>('ask');
  const [stars, setStars] = useState(0);
  const [mood, moodTone] = moods[stage];
  const reset = () => {
    setStage('ask');
    setStars(0);
  };

  return (
    <PhoneScreen>
      <header className="row" style={{ gap: 10, padding: '18px 16px 14px', borderBottom: '1px solid var(--divider)' }}>
        <Link to={paths.artist} aria-label="Back" className="icon-btn">
          <BackIcon size={22} />
        </Link>
        <div className="grow">
          <div style={{ fontSize: 18, fontWeight: 700 }}>Aarav · Shiva tattoo</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>Google Chat space · 6 members</div>
        </div>
        <span aria-live="polite" style={{ fontSize: 12 }}>
          <Tag tone={moodTone}>{mood}</Tag>
        </span>
      </header>

      <ScrollArea style={{ padding: 16, gap: 12 }}>
          <SystemLine>
            Space created when the artist was assigned
            <br />
            Invite sent to aarav.k@gmail.com · Joined 10:04 AM
          </SystemLine>

          <IncomingMessage ai author="ADI assistant">
            <Bubble>
              Welcome to your creative journey with Aliens Tattoo! This space connects you directly with your artist Vikram and our
              design team.
            </Bubble>
          </IncomingMessage>

          <OutgoingBubble>Hi, any update on my design? It has been a while.</OutgoingBubble>
          <div style={{ alignSelf: 'flex-end', fontSize: 12, color: 'var(--text-4)', marginTop: -6 }}>Aarav · 12:40 PM</div>

          <IncomingMessage ai author="ADI assistant · auto reply">
            <Bubble>
              Thank you for your message. Vikram is in a tattoo session right now and will reply with an update as soon as possible.
            </Bubble>
          </IncomingMessage>

          <Notice style={{ fontSize: 13, lineHeight: 1.45, padding: '10px 12px' }}>
            Only the team sees this · 2 hrs without a human reply. Vikram, Studio Manager and Design Ops alerted. AI replies do not
            stop the timer.
          </Notice>

          <IncomingMessage author="Vikram · Artist">
            <div className="stack" style={{ background: 'var(--surface-2)', borderRadius: '4px 18px 18px 18px', padding: 10, gap: 10 }}>
              <div
                style={{
                  height: 150,
                  borderRadius: 12,
                  background: 'var(--surface-3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <ShivaArt width={80} height={120} color="#9A9A9A" />
              </div>
              <div className="row row--between" style={{ padding: '0 4px' }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>Shiva_v1.pdf</span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    background: 'var(--green-bg)',
                    color: 'var(--green-text)',
                    padding: '3px 8px',
                    borderRadius: 6,
                  }}
                >
                  AI: design · version 1
                </span>
              </div>
            </div>
          </IncomingMessage>

          {stage === 'ask' && (
            <DecisionBox>
              <div style={{ fontSize: 16, fontWeight: 600 }}>Aarav, what do you think of version 1?</div>
              <Button size="md" onClick={() => setStage('approved')}>Approve design</Button>
              <Button size="md" variant="outline" onClick={() => setStage('changes')}>Request changes</Button>
            </DecisionBox>
          )}

          {stage === 'changes' && (
            <>
              <OutgoingBubble>Requested changes: make the face calmer and add more smoke at the bottom.</OutgoingBubble>
              <SystemLine color="var(--blue-text)">Zoho CRM updated · Revision 1 started · 24 hr deadline</SystemLine>
              <Button variant="small" style={{ alignSelf: 'center' }} onClick={reset}>Reset demo</Button>
            </>
          )}

          {stage === 'approved' && (
            <>
              <SystemLine color="var(--green-text)">Approved version 1 · Zoho CRM updated · Appointment planning started</SystemLine>
              <DecisionBox>
                <div className="muted" style={{ fontSize: 12 }}>Private to you · not visible to the artist or studio</div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>How was your design experience?</div>
                <div className="row" style={{ gap: 6 }} role="group" aria-label="Rating">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-label={`${n} stars`}
                      aria-pressed={stars === n}
                      onClick={() => setStars(n)}
                      className="icon-btn"
                      style={{ width: 48, height: 48, borderRadius: 12, background: 'var(--surface-2)' }}
                    >
                      <StarIcon size={26} filled={n <= stars} />
                    </button>
                  ))}
                </div>
                <div className="muted" style={{ fontSize: 14 }}>Next: how likely are you to recommend us, 0 to 10?</div>
              </DecisionBox>
              <Button variant="small" style={{ borderStyle: 'dashed', borderColor: '#444' }} onClick={() => setStage('done')}>
                Demo: tattoo done · Closed Won in CRM
              </Button>
            </>
          )}

          {stage === 'done' && (
            <>
              <IncomingMessage ai author="ADI assistant · Day 0">
                <Bubble>Congratulations on your new tattoo! Please follow the aftercare guide.</Bubble>
                <div className="row" style={{ background: 'var(--surface-2)', borderRadius: 12, padding: '10px 12px', fontSize: 15, fontWeight: 600, gap: 8 }}>
                  <FileIcon size={20} color="var(--red-text)" />
                  Aliens_Aftercare.pdf
                </div>
              </IncomingMessage>
              <IncomingMessage ai author="ADI assistant · Day 45">
                <Bubble>Hi Aarav, how is your tattoo healing? Send us a photo and we will check it. Any concern goes to your artist.</Bubble>
              </IncomingMessage>
              <Button variant="small" style={{ alignSelf: 'center' }} onClick={reset}>Reset demo</Button>
            </>
          )}
      </ScrollArea>

      <form
        className="row"
        style={{ padding: '10px 14px 26px', borderTop: '1px solid var(--divider)', gap: 10 }}
        onSubmit={(e) => e.preventDefault()}
      >
        <label htmlFor="msg" className="visually-hidden">Message</label>
        <input
          id="msg"
          placeholder="Message"
          style={{
            flex: 1,
            minWidth: 0,
            height: 48,
            borderRadius: 99,
            border: '1px solid var(--border-strong)',
            background: 'var(--surface)',
            color: 'var(--text)',
            padding: '0 18px',
            fontSize: 16,
          }}
        />
        <button type="button" aria-label="Speak" className="icon-btn" style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--chat-blue)' }}>
          <MicIcon size={22} />
        </button>
      </form>
    </PhoneScreen>
  );
}

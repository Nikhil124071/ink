import { useState, type ReactNode } from 'react';
import { paths } from '../routes';
import { AppHeader, Button, ButtonLink, Card, Chip, Dot, PageTitle, PhoneScreen, RolePill, ScrollArea } from '../components/ui';
import { CheckIcon, ImageIcon, MicIcon } from '../components/icons';
import { useApi } from '../api/ApiProvider';
import LiveDesignRequest from './DesignRequestLive';

const places = ['Wrist', 'Forearm', 'Upper arm', 'Full arm', 'Back', 'Chest'];
const sizes = ['Small', 'Medium', 'Big', 'Express'];
const tagOptions = ['HVT', 'Urgent', 'Escalation', 'Cover-up'];

const steps = [
  { text: 'Saved in Zoho CRM', when: 'now', color: 'var(--green-text)' },
  { text: 'AI picked 3 artists', when: 'now', color: 'var(--green-text)' },
  { text: 'Studio Manager assigns', when: 'next', color: 'var(--orange-text)' },
  { text: 'Client chat space + invite', when: 'after', color: 'var(--border-button)' },
];

export function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  const labelStyle = { fontSize: 15, fontWeight: 600, color: 'var(--text-2)' };
  return (
    <div className="stack" style={{ gap: 8 }} role={htmlFor ? undefined : 'group'} aria-label={htmlFor ? undefined : label}>
      {htmlFor ? (
        <label htmlFor={htmlFor} style={labelStyle}>{label}</label>
      ) : (
        <div style={labelStyle}>{label}</div>
      )}
      {children}
    </div>
  );
}

function SampleDesignRequest() {
  const [done, setDone] = useState(false);
  const [place, setPlace] = useState('Full arm');
  const [size, setSize] = useState('Big');
  const [tags, setTags] = useState<Record<string, boolean>>({ HVT: true });
  const [idea, setIdea] = useState('Japanese koi sleeve with waves and cherry blossom. Black and grey.');

  const activeTags = tagOptions.filter((t) => tags[t]);
  const summary = ['Koi sleeve', place, size, ...(activeTags.length ? [activeTags.join(', ')] : [])].join(' · ');

  return (
    <PhoneScreen>
      <AppHeader>
        <RolePill to={paths.studio}>CES</RolePill>
      </AppHeader>

      <ScrollArea style={{ gap: 18 }}>
        {!done ? (
          <>
            <PageTitle title="New design request" sub="Nisha Rao · Zoho #CRM-20841 · advance ₹15,000 paid" sample="SAMPLE · this form is not saved yet" />

            <Field label="What does the client want?" htmlFor="idea">
              <textarea
                id="idea"
                rows={3}
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                style={{
                  borderRadius: 16,
                  border: '1px solid var(--border-strong)',
                  background: 'var(--surface)',
                  color: 'var(--text)',
                  padding: 14,
                  fontSize: 16,
                  lineHeight: 1.4,
                  resize: 'none',
                }}
              />
              <Button variant="small" style={{ alignSelf: 'flex-start', height: 40, color: 'var(--text)', fontWeight: 600 }}>
                <MicIcon size={16} />
                Speak instead
              </Button>
            </Field>

            <Field label="Where on the body?">
              <div className="chip-row">
                {places.map((p) => (
                  <Chip key={p} selected={place === p} onClick={() => setPlace(p)}>{p}</Chip>
                ))}
              </div>
            </Field>

            <Field label="Size">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                {sizes.map((s) => (
                  <Chip key={s} selected={size === s} onClick={() => setSize(s)} style={{ padding: 0 }}>{s}</Chip>
                ))}
              </div>
            </Field>

            <Field label="Tags">
              <div className="chip-row">
                {tagOptions.map((t) => (
                  <Chip key={t} selected={!!tags[t]} onClick={() => setTags({ ...tags, [t]: !tags[t] })}>{t}</Chip>
                ))}
              </div>
            </Field>

            <div className="row" style={{ border: '1.5px dashed #444', borderRadius: 18, padding: 16 }}>
              <ImageIcon size={26} color="var(--text-3)" />
              <div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>2 reference photos added</div>
                <div className="muted" style={{ fontSize: 14 }}>AI marks these as references, not designs</div>
              </div>
            </div>

            <Button style={{ height: 56 }} onClick={() => setDone(true)}>Send for design</Button>
          </>
        ) : (
          <>
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: '50%',
                background: 'var(--green-bg)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <CheckIcon size={32} color="var(--green-text)" />
            </div>
            <h1 className="page-title" style={{ letterSpacing: 0 }}>Request sent</h1>
            <div style={{ fontSize: 16, color: 'var(--text-2)', lineHeight: 1.5 }}>{summary}</div>
            <Card size="lg" className="stack" style={{ gap: 12, borderRadius: 20 }}>
              {steps.map((s) => (
                <div key={s.text} className="row">
                  <Dot color={s.color} size={12} />
                  <div className="grow" style={{ fontSize: 16 }}>{s.text}</div>
                  <span className="muted" style={{ fontSize: 13 }}>{s.when}</span>
                </div>
              ))}
            </Card>
            <div className="muted" style={{ fontSize: 15 }}>AI best match: Vikram (98%). Studio Manager confirms.</div>
            <ButtonLink to={paths.studio}>See in Studio Manager</ButtonLink>
            <Button variant="outline" style={{ height: 48, fontSize: 16 }} onClick={() => setDone(false)}>New request</Button>
          </>
        )}
      </ScrollArea>
    </PhoneScreen>
  );
}

/** Saves to the design registry when a server is available; otherwise the labelled sample. */
export default function DesignRequest() {
  const { status } = useApi();
  return status === 'ready' ? <LiveDesignRequest /> : <SampleDesignRequest />;
}

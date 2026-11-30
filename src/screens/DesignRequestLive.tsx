import { useMemo, useState } from 'react';
import { paths } from '../routes';
import { useApi, useApiData } from '../api/ApiProvider';
import { inr, stageLabel, type DesignDto } from '../api/types';
import { AppHeader, Button, ButtonLink, Card, Chip, Dot, Notice, PageTitle, PhoneScreen, RolePill, SampleBadge, ScrollArea } from '../components/ui';
import { CheckIcon } from '../components/icons';
import { Field } from './DesignRequest';
import { STYLES } from '../core/simulator';

const places = ['Wrist', 'Forearm', 'Upper arm', 'Full arm', 'Back', 'Chest', 'Other'];
const sizes = [
  ['small', 'Small'],
  ['medium', 'Medium'],
  ['large', 'Big'],
  ['complex', 'Complex'],
] as const;
const urgencies = [
  ['normal', 'Normal'],
  ['priority', 'Urgent'],
  ['express', 'Express'],
  ['escalated', 'Escalation'],
] as const;

const inputStyle = {
  height: 48,
  borderRadius: 14,
  border: '1px solid var(--border-strong)',
  background: 'var(--surface)',
  color: 'var(--text)',
  padding: '0 14px',
  fontSize: 16,
  width: '100%',
} as const;

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

/** CES / Studio Manager: raise a design request into the registry. */
export default function LiveDesignRequest() {
  const { me, call } = useApi();
  const studios = useApiData<{ code: string; name: string }[]>('studios');
  const myStudios = useMemo(
    () => (studios.data ?? []).filter((s) => me?.studios.includes('*') || me?.studios.includes(s.code) || (me?.clusters.length ?? 0) > 0),
    [studios.data, me],
  );

  const [studioCode, setStudio] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientContact, setClientContact] = useState('');
  const [brief, setBrief] = useState('');
  const [category, setCategory] = useState('');
  const [placement, setPlacement] = useState('');
  const [complexity, setComplexity] = useState<(typeof sizes)[number][0] | ''>('');
  const [urgency, setUrgency] = useState<(typeof urgencies)[number][0]>('normal');
  const [coverUp, setCoverUp] = useState(false);
  const [multiSession, setMultiSession] = useState(false);
  const [value, setValue] = useState('');
  const [advance, setAdvance] = useState('');
  const [deadline, setDeadline] = useState('');
  const [requestKey, setRequestKey] = useState(newKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<DesignDto | null>(null);

  const studio = studioCode || myStudios[0]?.code || '';
  const missing = [
    !studio && 'studio',
    clientName.trim().length < 2 && 'client name',
    brief.trim().length < 10 && 'what the client wants',
    !category && 'style',
    !complexity && 'size',
  ].filter(Boolean) as string[];

  if (!me?.can.create)
    return (
      <PhoneScreen>
        <AppHeader>
          <RolePill to={paths.studio}>{me?.roleLabel ?? 'CES'}</RolePill>
        </AppHeader>
        <ScrollArea>
          <PageTitle title="New design request" />
          <Notice>Your role ({me?.roleLabel}) cannot raise design requests. CES and Studio Managers can.</Notice>
        </ScrollArea>
      </PhoneScreen>
    );

  async function submit() {
    if (missing.length || saving) return;
    setSaving(true);
    setError(null);
    try {
      const r = await call<{ created: boolean; design: DesignDto }>('designs', {
        method: 'POST',
        body: {
          studioCode: studio,
          clientName: clientName.trim(),
          clientContact: clientContact.trim() || undefined,
          brief: brief.trim(),
          category,
          placement: placement || undefined,
          complexity,
          urgency,
          coverUp,
          multiSession,
          tattooValue: Number(value) || 0,
          advanceReceived: Number(advance) || 0,
          designDeadline: deadline ? new Date(`${deadline}T21:30:00+05:30`).toISOString() : undefined,
          requestKey,
        },
      });
      setCreated(r.design);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setCreated(null);
    setClientName('');
    setClientContact('');
    setBrief('');
    setCategory('');
    setPlacement('');
    setComplexity('');
    setUrgency('normal');
    setCoverUp(false);
    setValue('');
    setAdvance('');
    setDeadline('');
    setRequestKey(newKey());
  }

  return (
    <PhoneScreen>
      <AppHeader>
        <RolePill to={paths.studio}>{me.roleLabel}</RolePill>
      </AppHeader>
      <ScrollArea style={{ gap: 18 }}>
        {created ? (
          <>
            <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--green-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <CheckIcon size={32} color="var(--green-text)" />
            </div>
            <h1 className="page-title">Request {created.id} saved</h1>
            {created.dataSource !== 'live' && <SampleBadge>SIMULATED STUDIO · test record</SampleBadge>}
            <div style={{ fontSize: 16, color: 'var(--text-2)', lineHeight: 1.5 }}>
              {created.clientName} · {created.category} · {stageLabel(created.complexity)} · {created.studioCode}
              {created.tattooValue !== undefined && ` · ${inr(created.tattooValue)}`}
            </div>
            <Card size="lg" className="stack" style={{ gap: 12, borderRadius: 20 }}>
              {[
                ['Saved in Aliens Intelligence', 'done', 'var(--green-text)'],
                ['Studio Manager assigns an artist', 'next', 'var(--orange-text)'],
                ['Client chat space + invite', 'after', 'var(--border-button)'],
                ['Zoho CRM update', 'not connected', 'var(--border-button)'],
              ].map(([t, w, c]) => (
                <div key={t} className="row">
                  <Dot color={c} size={12} />
                  <div className="grow" style={{ fontSize: 16 }}>{t}</div>
                  <span className="muted" style={{ fontSize: 13 }}>{w}</span>
                </div>
              ))}
            </Card>
            <ButtonLink to={paths.studio}>See in Studio Manager</ButtonLink>
            <Button variant="outline" style={{ height: 48, fontSize: 16 }} onClick={reset}>New request</Button>
          </>
        ) : (
          <>
            <PageTitle title="New design request" sub={`${me.name} · ${me.roleLabel}`} />

            <Field label="Studio" htmlFor="studio">
              <select id="studio" value={studio} onChange={(e) => setStudio(e.target.value)} style={inputStyle}>
                {myStudios.map((s) => (
                  <option key={s.code} value={s.code}>{s.name} ({s.code})</option>
                ))}
              </select>
            </Field>

            <Field label="Client name" htmlFor="client">
              <input id="client" value={clientName} onChange={(e) => setClientName(e.target.value)} autoComplete="off" style={inputStyle} />
            </Field>
            <Field label="Client email or phone (optional, stored only as a fingerprint)" htmlFor="contact">
              <input id="contact" value={clientContact} onChange={(e) => setClientContact(e.target.value)} autoComplete="off" style={inputStyle} />
            </Field>

            <Field label="What does the client want?" htmlFor="idea">
              <textarea
                id="idea"
                rows={3}
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                placeholder="e.g. Japanese koi sleeve with waves and cherry blossom, black and grey"
                style={{ ...inputStyle, height: 'auto', padding: 14, lineHeight: 1.4, resize: 'none' }}
              />
            </Field>

            <Field label="Style" htmlFor="style">
              <select id="style" value={category} onChange={(e) => setCategory(e.target.value)} style={inputStyle}>
                <option value="">Choose a style</option>
                {STYLES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </Field>

            <Field label="Where on the body?">
              <div className="chip-row">
                {places.map((p) => (
                  <Chip key={p} selected={placement === p} onClick={() => setPlacement(placement === p ? '' : p)}>{p}</Chip>
                ))}
              </div>
            </Field>

            <Field label="Size">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                {sizes.map(([k, l]) => (
                  <Chip key={k} selected={complexity === k} onClick={() => setComplexity(k)} style={{ padding: 0 }}>{l}</Chip>
                ))}
              </div>
            </Field>

            <Field label="Priority">
              <div className="chip-row">
                {urgencies.map(([k, l]) => (
                  <Chip key={k} selected={urgency === k} onClick={() => setUrgency(k)}>{l}</Chip>
                ))}
                <Chip selected={coverUp} onClick={() => setCoverUp(!coverUp)}>Cover-up</Chip>
                <Chip selected={multiSession} onClick={() => setMultiSession(!multiSession)}>Multi-session</Chip>
              </div>
            </Field>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Field label="Tattoo value (₹)" htmlFor="value">
                <input id="value" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} style={inputStyle} />
              </Field>
              <Field label="Advance paid (₹)" htmlFor="advance">
                <input id="advance" inputMode="numeric" value={advance} onChange={(e) => setAdvance(e.target.value.replace(/\D/g, ''))} style={inputStyle} />
              </Field>
            </div>
            <Field label="Design needed by" htmlFor="deadline">
              <input id="deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} style={{ ...inputStyle, colorScheme: 'dark' }} />
            </Field>

            {error && <Notice>{error}</Notice>}
            {missing.length > 0 && <div className="muted" style={{ fontSize: 14 }}>Still needed: {missing.join(', ')}.</div>}
            <Button style={{ height: 56 }} onClick={submit} disabled={missing.length > 0 || saving}>
              {saving ? 'Saving…' : 'Send for design'}
            </Button>
          </>
        )}
      </ScrollArea>
    </PhoneScreen>
  );
}

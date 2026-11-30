/**
 * CES lobby (R4): check clients in, see consultation capacity per studio, and avoid sending
 * consultations to studios that are already full. Only a first name or initials is stored.
 */
import { useState } from 'react';
import { useApi, useApiData } from '../api/ApiProvider';
import { AppHeader, Button, Card, Chip, Notice, PageTitle, PhoneScreen, RolePill, SampleBadge, ScrollArea, Tag } from '../components/ui';
import { paths } from '../routes';

type Cap = { studios: { studioCode: string; consultation: { freeArtists: number; waiting: number; capacity: number; status: string }; lobbyWaiting: number }[]; artists: { id: string; name: string; studioCode: string; now: string }[] };
type Visit = { id: number; studioCode: string; clientLabel: string; purpose: string; state: string; checkedInAt: string; dataSource: string };
const PURPOSES = [['consultation', 'Consultation'], ['tattoo', 'Tattoo'], ['touch_up', 'Touch-up'], ['enquiry', 'Enquiry']] as const;
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export default function CesLobby() {
  const api = useApi();
  const cap = useApiData<Cap>('capacity?days=1');
  const lobby = useApiData<Visit[]>('lobby');
  const [studio, setStudio] = useState('');
  const [label, setLabel] = useState('');
  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number][0]>('consultation');
  const [override, setOverride] = useState('');
  const [warning, setWarning] = useState<{ text: string; suggestions: { studioCode: string; freeArtists: number; waiting: number }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pickArtist, setPickArtist] = useState<number | null>(null);

  const checkIn = async () => {
    setErr(null);
    try {
      const r = await api.call<{ created: boolean; warning?: string; suggestions?: { studioCode: string; freeArtists: number; waiting: number }[] }>('lobby', {
        method: 'POST',
        body: { studio, clientLabel: label, purpose, overrideReason: warning && override.trim() ? override.trim() : undefined },
      });
      if (!r.created) return setWarning({ text: r.warning ?? 'Studio is full.', suggestions: r.suggestions ?? [] });
      setLabel('');
      setOverride('');
      setWarning(null);
      lobby.reload();
      cap.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const move = (id: number, state: string, artistId?: string) =>
    api.call(`lobby/${id}`, { method: 'PATCH', body: { state, artistId } }).then(() => (lobby.reload(), cap.reload(), setPickArtist(null)), (e: Error) => setErr(e.message));

  const ready = api.status === 'ready';
  const studios = cap.data?.studios ?? [];
  return (
    <PhoneScreen>
      <AppHeader>
        <RolePill to={paths.ces}>CES · Lobby</RolePill>
      </AppHeader>
      <ScrollArea>
        <div className="stack" style={{ gap: 12 }}>
          <PageTitle title="Lobby & consultations" sub="Check clients in and send consultations where an artist is free." />
          {!ready && <Notice>Sign in to use the lobby.</Notice>}
          {cap.data?.artists.some((a) => a.id.startsWith('SIM')) && <SampleBadge>SIMULATED studios and artists</SampleBadge>}
          {err && <Notice>{err}</Notice>}
          {studios.map((s) => (
            <button key={s.studioCode} type="button" className="option" aria-pressed={studio === s.studioCode} onClick={() => (setStudio(s.studioCode), setWarning(null))}>
              <div className="row row--between">
                <span style={{ fontSize: 17, fontWeight: 700 }}>{s.studioCode}</span>
                <Tag tone={s.consultation.status === 'full' ? 'red' : s.consultation.status === 'busy' ? 'orange' : 'green'}>
                  {s.consultation.status === 'full' ? 'Full' : `${s.consultation.freeArtists} artist${s.consultation.freeArtists === 1 ? '' : 's'} free`}
                </Tag>
              </div>
              <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>{s.consultation.waiting} waiting for a consultation · {s.lobbyWaiting} in the lobby</div>
            </button>
          ))}
          {studio && (
            <Card className="stack" style={{ gap: 10 }}>
              <label htmlFor="client-label" style={{ fontSize: 15, fontWeight: 600 }}>Client first name or initials</label>
              <input id="client-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Priya or P.S." autoComplete="off" />
              <div className="chip-row" role="group" aria-label="Purpose">
                {PURPOSES.map(([k, l]) => (
                  <Chip key={k} selected={purpose === k} onClick={() => (setPurpose(k), setWarning(null))}>{l}</Chip>
                ))}
              </div>
              {warning && (
                <div className="stack" style={{ gap: 8 }}>
                  <Notice>{warning.text}</Notice>
                  {warning.suggestions.map((x) => (
                    <Button key={x.studioCode} variant="outline" size="md" onClick={() => (setStudio(x.studioCode), setWarning(null))}>
                      Send to {x.studioCode} ({x.freeArtists} free, {x.waiting} waiting)
                    </Button>
                  ))}
                  <input className="input" aria-label="Why it must be this studio" placeholder="Why it must be this studio" value={override} onChange={(e) => setOverride(e.target.value)} />
                </div>
              )}
              <Button disabled={!label.trim() || (!!warning && override.trim().length < 10)} onClick={checkIn}>Check in to {studio}</Button>
            </Card>
          )}
          {(lobby.data ?? []).filter((v) => v.state === 'waiting' || v.state === 'with_artist').map((v) => (
            <Card key={v.id} className="stack" style={{ gap: 8, padding: '12px 14px' }}>
              <div className="row row--between">
                <span style={{ fontSize: 16, fontWeight: 700 }}>{v.clientLabel} · {PURPOSES.find((p) => p[0] === v.purpose)?.[1]}</span>
                <Tag tone={v.state === 'waiting' ? 'orange' : 'blue'}>{v.state === 'waiting' ? `Waiting since ${time(v.checkedInAt)}` : 'With artist'}</Tag>
              </div>
              <div className="muted" style={{ fontSize: 14 }}>{v.studioCode}</div>
              {pickArtist === v.id ? (
                <div className="chip-row">
                  {(cap.data?.artists ?? []).filter((a) => a.studioCode === v.studioCode && a.now === 'available').map((a) => (
                    <Chip key={a.id} selected={false} onClick={() => move(v.id, 'with_artist', a.id)}>{a.name}</Chip>
                  ))}
                  {!(cap.data?.artists ?? []).some((a) => a.studioCode === v.studioCode && a.now === 'available') && <span className="muted">No artist free right now.</span>}
                </div>
              ) : (
                <div className="row" style={{ gap: 8 }}>
                  {v.state === 'waiting' && <Button variant="outline" size="md" onClick={() => setPickArtist(v.id)}>Send to artist</Button>}
                  <Button variant="outline" size="md" onClick={() => move(v.id, 'done')}>Done</Button>
                  {v.state === 'waiting' && <Button variant="ghost" size="md" onClick={() => move(v.id, 'left')}>Left</Button>}
                </div>
              )}
            </Card>
          ))}
        </div>
      </ScrollArea>
    </PhoneScreen>
  );
}

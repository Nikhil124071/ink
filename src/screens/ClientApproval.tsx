import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AppHeader, Button, Notice, PageTitle, PhoneScreen, ScrollArea } from '../components/ui';
import { StarIcon } from '../components/icons';

type View = {
  designId: string;
  clientFirstName: string;
  category: string;
  placement: string | null;
  artistFirstName: string;
  version: number;
  format: 'image' | 'pdf';
  hasFile: boolean;
  status: 'awaiting_decision' | 'approved' | 'changes_requested' | 'expired' | 'superseded';
  canGiveFeedback: boolean;
};

/** The client's page from the single-use link: their design, Approve or Request changes, then a rating. No login. */
export default function ClientApproval() {
  const { token = '' } = useParams();
  const base = `${import.meta.env.BASE_URL}api/client/${token}`;
  const [v, setV] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'view' | 'changes'>('view');
  const [note, setNote] = useState('');
  const [stars, setStars] = useState(0);
  const [nps, setNps] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState(false);

  const load = () =>
    fetch(base)
      .then(async (r) => (r.ok ? setV(await r.json()) : setError((await r.json().catch(() => ({}))).error ?? 'This link is not valid.')))
      .catch(() => setError('Cannot reach Aliens Tattoo right now. Try again in a minute.'));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function post(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`${base}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Something went wrong.');
      return j;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <PhoneScreen>
      <AppHeader />
      <ScrollArea style={{ gap: 18 }}>
        {error && !v && <Notice>{error}</Notice>}
        {v && (
          <>
            <PageTitle title={`Hi ${v.clientFirstName || 'there'}, your design is ready`} sub={`${v.category}${v.placement ? ` · ${v.placement}` : ''} · version ${v.version} · by ${v.artistFirstName}`} />
            {v.hasFile &&
              (v.format === 'pdf' ? (
                <a className="btn btn--outline btn--md" href={`${base}/file`} target="_blank" rel="noreferrer">Open the design (PDF)</a>
              ) : (
                <img src={`${base}/file`} alt={`Your ${v.category} design, version ${v.version}`} style={{ width: '100%', borderRadius: 18, background: 'var(--surface)' }} />
              ))}
            {error && <Notice>{error}</Notice>}

            {v.status === 'awaiting_decision' && mode === 'view' && (
              <>
                <Button disabled={busy} onClick={async () => (await post('decision', { decision: 'approve' })) && load()}>Approve this design</Button>
                <Button variant="outline" onClick={() => setMode('changes')}>Request changes</Button>
              </>
            )}
            {v.status === 'awaiting_decision' && mode === 'changes' && (
              <>
                <label htmlFor="changes" style={{ fontSize: 15, fontWeight: 600 }}>What would you like changed?</label>
                <textarea id="changes" rows={4} value={note} onChange={(e) => setNote(e.target.value)} style={{ borderRadius: 16, border: '1px solid var(--border-strong)', background: 'var(--surface)', color: 'var(--text)', padding: 14, fontSize: 16 }} />
                <Button disabled={busy || !note.trim()} onClick={async () => (await post('decision', { decision: 'changes', note })) && load()}>Send to my artist</Button>
                <Button variant="ghost" onClick={() => setMode('view')}>Back</Button>
              </>
            )}
            {v.status === 'changes_requested' && <div className="success-box">Thanks. Your artist has your notes and will share an updated version.</div>}
            {v.status === 'superseded' && <Notice>There is a newer version of your design. Use the latest link from your artist.</Notice>}
            {v.status === 'expired' && <Notice>This link has expired. Ask your artist for a new one.</Notice>}
            {v.status === 'approved' && !v.canGiveFeedback && !thanks && <div className="success-box">Approved. Your studio will confirm your tattoo appointment.</div>}

            {v.canGiveFeedback && !thanks && (
              <div className="stack" style={{ gap: 12 }}>
                <div className="success-box">Approved. Your studio will confirm your tattoo appointment.</div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>How was your design experience?</div>
                <div className="row" style={{ gap: 6 }} role="group" aria-label="Rating">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" aria-label={`${n} stars`} aria-pressed={stars === n} onClick={() => setStars(n)} className="icon-btn" style={{ width: 48, height: 48, borderRadius: 12, background: 'var(--surface-2)' }}>
                      <StarIcon size={26} filled={n <= stars} />
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: 15 }}>How likely are you to recommend Aliens Tattoo to a friend? (0–10)</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6 }}>
                  {Array.from({ length: 11 }, (_, n) => (
                    <button key={n} type="button" className="chip chip--sm" aria-pressed={nps === n} onClick={() => setNps(n)} style={{ padding: 0 }}>{n}</button>
                  ))}
                </div>
                <Button disabled={!stars || busy} onClick={async () => (await post('feedback', { stars, nps: nps ?? undefined })) && setThanks(true)}>Send</Button>
                <div className="fine-print">Your rating is private to the studio management.</div>
              </div>
            )}
            {thanks && <div className="success-box">Thank you!</div>}
          </>
        )}
      </ScrollArea>
    </PhoneScreen>
  );
}

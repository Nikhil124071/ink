import { useState } from 'react';
import { AppHeader, Button, Notice, PageTitle, PhoneScreen, ScrollArea } from '../components/ui';
import { GOOGLE_CLIENT_ID } from '../google/GoogleChatProvider';

/**
 * Owner-only, read-only export of the old ADI Apps Script code through the official
 * Apps Script API. Saves one JSON file to the owner's own Google Drive, where Claude
 * reads it through the Drive connection. Changes nothing in the script or its deployment.
 */
const SCOPES = 'https://www.googleapis.com/auth/script.projects.readonly https://www.googleapis.com/auth/drive.file';

type GIS = { accounts: { oauth2: { initTokenClient: (c: { client_id: string; scope: string; callback: (r: { access_token?: string; error?: string }) => void }) => { requestAccessToken: () => void } } } };

function loadGis(): Promise<GIS> {
  const w = window as unknown as { google?: GIS };
  if (w.google?.accounts) return Promise.resolve(w.google);
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => res((window as unknown as { google: GIS }).google);
    s.onerror = () => rej(new Error('Could not load Google sign-in.'));
    document.head.appendChild(s);
  });
}

export default function RecoverBackend() {
  const [scriptId, setScriptId] = useState('');
  const [state, setState] = useState<'idle' | 'working' | 'done'>('idle');
  const [msg, setMsg] = useState<string | null>(null);

  async function run() {
    setMsg(null);
    setState('working');
    try {
      const g = await loadGis();
      const token = await new Promise<string>((resolve, reject) =>
        g.accounts.oauth2.initTokenClient({ client_id: GOOGLE_CLIENT_ID, scope: SCOPES, callback: (r) => (r.access_token ? resolve(r.access_token) : reject(new Error(r.error ?? 'Sign-in cancelled'))) }).requestAccessToken(),
      );
      const id = scriptId.trim().match(/[-\w]{25,}/)?.[0];
      if (!id) throw new Error('Paste the Script ID from Apps Script → Project Settings.');
      const res = await fetch(`https://script.googleapis.com/v1/projects/${id}/content`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await res.json();
      if (!res.ok) {
        const m = String(body?.error?.message ?? res.status);
        throw new Error(/has not been used|disabled/i.test(m) ? 'The Apps Script API is off for the Google Cloud project (step 1).' : /User has not enabled/i.test(m) ? 'Turn on "Google Apps Script API" in your Apps Script settings (step 2).' : m);
      }
      const files = (body.files ?? []) as { name: string; type: string; source: string }[];
      const name = `ADI Apps Script export ${new Date().toISOString().slice(0, 10)}.json`;
      const meta = { name, mimeType: 'application/json' };
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
      form.append('file', new Blob([JSON.stringify({ scriptId: id, exportedAt: new Date().toISOString(), files }, null, 2)], { type: 'application/json' }));
      const up = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      if (!up.ok) throw new Error('Saving to Drive failed.');
      setMsg(`Saved "${name}" (${files.length} files) to your Google Drive. Tell Claude it is done.`);
      setState('done');
    } catch (e) {
      setMsg((e as Error).message);
      setState('idle');
    }
  }

  return (
    <PhoneScreen>
      <AppHeader />
      <ScrollArea>
        <PageTitle title="Recover the old ADI code" sub="Read-only. Nothing in the old system changes." />
        <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6, fontSize: 15, color: 'var(--text-2)' }}>
          <li>
            Turn on the Apps Script API for the app:{' '}
            <a href="https://console.cloud.google.com/apis/library/script.googleapis.com?project=281462450638" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>open, click Enable</a>.
          </li>
          <li>
            Allow API access to your scripts:{' '}
            <a href="https://script.google.com/home/usersettings" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>open, switch "Google Apps Script API" on</a>.
          </li>
          <li>Open the "Design Ops Test" sheet → Extensions → Apps Script → Project Settings (gear) → copy the Script ID.</li>
          <li>Paste it below, press Export and approve the Google prompt.</li>
        </ol>
        <label htmlFor="sid" style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-2)' }}>Script ID</label>
        <input id="sid" value={scriptId} onChange={(e) => setScriptId(e.target.value)} autoComplete="off" style={{ height: 48, borderRadius: 14, border: '1px solid var(--border-strong)', background: 'var(--surface)', color: 'var(--text)', padding: '0 14px', fontSize: 15 }} />
        {msg && <Notice>{msg}</Notice>}
        <Button onClick={run} disabled={state === 'working' || !scriptId.trim()}>{state === 'working' ? 'Exporting…' : 'Export to my Drive'}</Button>
      </ScrollArea>
    </PhoneScreen>
  );
}

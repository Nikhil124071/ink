/** Notification centre: alerts for my role in my studios and notices addressed to me. */
import { Link, useNavigate } from 'react-router-dom';
import { useApi, useApiData } from '../api/ApiProvider';
import { AppHeader, Button, Card, Notice, PageTitle, PhoneScreen, ScrollArea } from '../components/ui';
import { paths } from '../routes';

type Item = { id: number; kind: string; designId: string | null; message: string; createdAt: string; readAt: string | null };
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export default function Notifications() {
  const { status, call } = useApi();
  const nav = useNavigate();
  const n = useApiData<{ unread: number; items: Item[] }>('notifications');
  const read = (path: string) => call(path, { method: 'POST' }).then(n.reload, () => undefined);
  return (
    <PhoneScreen>
      <AppHeader>
        <button type="button" className="chip chip--sm" onClick={() => nav(-1)}>← Back</button>
      </AppHeader>
      <ScrollArea>
        <div className="stack" style={{ gap: 12 }}>
          <PageTitle title="Notifications" sub={n.data ? `${n.data.unread} unread` : undefined} />
          {status !== 'ready' && <Notice>Sign in to see your notifications.</Notice>}
          {n.error && <Notice>{n.error}</Notice>}
          {(n.data?.unread ?? 0) > 0 && <Button variant="outline" size="md" onClick={() => read('notifications/read-all')}>Mark all as read</Button>}
          {n.data?.items.length === 0 && <div className="muted">Nothing yet.</div>}
          {n.data?.items.map((x) => (
            <Card key={x.id} className="stack" style={{ gap: 6, padding: '12px 14px', opacity: x.readAt ? 0.65 : 1 }}>
              <div className="row row--between">
                <span style={{ fontWeight: x.readAt ? 500 : 700 }}>{x.message}</span>
              </div>
              <div className="row row--between muted" style={{ fontSize: 13 }}>
                <span>{when(x.createdAt)}{x.readAt ? ' · read' : ''}</span>
                <span className="row" style={{ gap: 8 }}>
                  {x.designId && <Link to={paths.design(x.designId)} onClick={() => !x.readAt && read(`notifications/${x.id}/read`)} style={{ textDecoration: 'underline' }}>Open</Link>}
                  {!x.readAt && <button type="button" className="chip chip--sm" onClick={() => read(`notifications/${x.id}/read`)}>Mark read</button>}
                </span>
              </div>
            </Card>
          ))}
        </div>
      </ScrollArea>
    </PhoneScreen>
  );
}

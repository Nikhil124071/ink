import { useApiData } from '../api/ApiProvider';
import { AppHeader, Card, Notice, PageTitle, PhoneScreen, ScrollArea, Tag } from '../components/ui';

type Health = {
  checkedAt: string;
  database: { kind: string; migrations: string[] };
  chatMonitor: { configured: boolean; registered: number; failing: number; last: string | null };
  notifications: { queued: number; failed: number; sent24h: number };
  escalations: { open: number; overdue: number };
  crm: { mode: string; checkpoints: { module: string; status: string; last_run: string | null; last_error: string | null }[]; lastReconciliation: { checked: number; missingInAdi: number; missingInCrm: number; mismatched: number } | null };
  ai: { providers: string[]; realClientDataApproved: boolean; dailyLimitUsd: number; today: string | null; month: string | null; errors: number };
  calendar: { mode: string; writesOnlyToTestCalendar: boolean; linked: number; failing: number; last: string | null };
  actions: { open: number; overdue: number };
  security: { denied24h: number };
  version: string;
};

function Row({ label, value, tone }: { label: string; value: string | number; tone?: 'red' | 'orange' | 'green' | 'neutral' }) {
  return (
    <div className="row row--between" style={{ fontSize: 15 }}>
      <span className="muted">{label}</span>
      {tone ? <Tag tone={tone}>{String(value)}</Tag> : <span style={{ fontWeight: 600 }}>{value}</span>}
    </div>
  );
}

/** Administrator command centre (§42): is everything running? */
export default function AdminHealth() {
  const h = useApiData<Health>('admin/health');
  const x = h.data;
  return (
    <PhoneScreen>
      <AppHeader />
      <ScrollArea>
        <PageTitle title="System health" sub={x ? `Checked ${new Date(x.checkedAt).toLocaleTimeString('en-IN')} · version ${x.version}` : 'Loading…'} />
        {h.error && <Notice>{h.error}</Notice>}
        {x && (
          <>
            <Card className="stack" style={{ gap: 8 }}>
              <strong>Database</strong>
              <Row label="Engine" value={x.database.kind === 'postgres' ? 'PostgreSQL' : 'Test database (simulated)'} tone={x.database.kind === 'postgres' ? 'green' : 'orange'} />
              <Row label="Migrations applied" value={x.database.migrations.length} />
            </Card>
            <Card className="stack" style={{ gap: 8 }}>
              <strong>Google Chat monitoring</strong>
              <Row label="Monitor account" value={x.chatMonitor.configured ? 'Configured' : 'Not set up'} tone={x.chatMonitor.configured ? 'green' : 'orange'} />
              <Row label="Spaces registered" value={x.chatMonitor.registered} />
              <Row label="Spaces failing" value={x.chatMonitor.failing} tone={x.chatMonitor.failing ? 'red' : 'green'} />
              <Row label="Last sync" value={x.chatMonitor.last ? new Date(x.chatMonitor.last).toLocaleString('en-IN') : 'Never'} />
            </Card>
            <Card className="stack" style={{ gap: 8 }}>
              <strong>Alerts</strong>
              <Row label="Waiting to send" value={x.notifications.queued} tone={x.notifications.queued > 20 ? 'orange' : 'neutral'} />
              <Row label="Failed" value={x.notifications.failed} tone={x.notifications.failed ? 'red' : 'green'} />
              <Row label="Sent in 24 h" value={x.notifications.sent24h} />
              <Row label="Open escalations" value={x.escalations.open} />
              <Row label="Overdue escalations" value={x.escalations.overdue} tone={x.escalations.overdue ? 'red' : 'green'} />
            </Card>
            <Card className="stack" style={{ gap: 8 }}>
              <strong>CRM</strong>
              <Row label="Mode" value={x.crm.mode === 'live' ? 'LIVE Zoho' : 'SIMULATOR'} tone={x.crm.mode === 'live' ? 'red' : 'orange'} />
              {x.crm.checkpoints.map((c) => (
                <Row key={c.module} label={`${c.module} sync`} value={c.status} tone={c.status === 'ok' ? 'green' : 'red'} />
              ))}
              {x.crm.lastReconciliation && <Row label="Last reconciliation" value={`${x.crm.lastReconciliation.mismatched} mismatches of ${x.crm.lastReconciliation.checked}`} />}
            </Card>
            <Card className="stack" style={{ gap: 8 }}>
              <strong>Calendar</strong>
              <Row label="Mode" value={x.calendar.mode === 'google' ? 'Google Calendar' : x.calendar.mode === 'sim' ? 'SIMULATED calendar' : 'Off'} tone={x.calendar.mode === 'google' ? 'green' : 'orange'} />
              <Row label="Writes to" value={x.calendar.writesOnlyToTestCalendar ? 'Test calendar only' : 'Operational calendars (approved)'} />
              <Row label="Appointments on a calendar" value={x.calendar.linked} />
              <Row label="Failing to sync" value={x.calendar.failing} tone={x.calendar.failing ? 'red' : 'green'} />
            </Card>
            <Card className="stack" style={{ gap: 8 }}>
              <strong>Action Centre</strong>
              <Row label="Open actions" value={x.actions.open} />
              <Row label="Overdue" value={x.actions.overdue} tone={x.actions.overdue ? 'orange' : 'green'} />
            </Card>
            <Card className="stack" style={{ gap: 8 }}>
              <strong>AI</strong>
              <Row label="Providers with keys" value={x.ai.providers.join(', ') || 'None (rules only)'} />
              <Row label="Real client chats" value={x.ai.realClientDataApproved ? 'Approved' : 'Not approved'} tone={x.ai.realClientDataApproved ? 'green' : 'orange'} />
              <Row label="Spend today / month" value={`$${Number(x.ai.today ?? 0).toFixed(2)} / $${Number(x.ai.month ?? 0).toFixed(2)} (cap $${x.ai.dailyLimitUsd}/day)`} />
              <Row label="AI errors in 24 h" value={x.ai.errors} tone={x.ai.errors ? 'orange' : 'green'} />
            </Card>
            <Card className="stack" style={{ gap: 8 }}>
              <strong>Security</strong>
              <Row label="Denied requests in 24 h" value={x.security.denied24h} />
            </Card>
          </>
        )}
      </ScrollArea>
    </PhoneScreen>
  );
}

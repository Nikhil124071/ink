import { useGoogleChat } from '../google/GoogleChatProvider';
import { Button, Notice } from './ui';
import { ChatIcon } from './icons';

/** Sign-in card for Google Chat. Shows a setup note when this build has no OAuth client ID. */
export function ConnectGoogleChat({ compact }: { compact?: boolean }) {
  const { configured, token, connecting, error, connect } = useGoogleChat();
  if (token) return null;

  if (!configured)
    return (
      <Notice style={{ fontSize: 14 }}>
        Showing sample chats. Google Chat is not set up for this site yet (it needs a Google OAuth client ID).
      </Notice>
    );

  return (
    <div className="card card--lg stack" style={{ gap: 12 }}>
      {!compact && (
        <div className="row">
          <ChatIcon size={22} color="var(--blue-text)" />
          <div style={{ fontSize: 17, fontWeight: 700 }}>Connect Google Chat</div>
        </div>
      )}
      <div className="muted" style={{ fontSize: 15, lineHeight: 1.45 }}>
        Sign in with your studio Google account to see and answer your real client spaces.
      </div>
      <Button size="md" onClick={connect} disabled={connecting}>
        {connecting ? 'Waiting for Google…' : 'Sign in with Google'}
      </Button>
      {error && <div style={{ fontSize: 14, color: 'var(--red-text)' }}>{error}</div>}
    </div>
  );
}

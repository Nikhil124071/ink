import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { paths } from '../routes';
import { AiBadge } from './ui';
import { BackIcon, MicIcon } from './icons';

export function ChatHeader({ title, sub, back = paths.artist, children }: { title: ReactNode; sub: ReactNode; back?: string; children?: ReactNode }) {
  return (
    <header className="row" style={{ gap: 10, padding: '18px 16px 14px', borderBottom: '1px solid var(--divider)' }}>
      <Link to={back} aria-label="Back" className="icon-btn">
        <BackIcon size={22} />
      </Link>
      <div className="grow">
        <div className="ellipsis" style={{ fontSize: 18, fontWeight: 700 }}>{title}</div>
        <div className="muted ellipsis" style={{ fontSize: 13, marginTop: 2 }}>{sub}</div>
      </div>
      {children}
    </header>
  );
}

export function IncomingMessage({ author, ai, children }: { author: ReactNode; ai?: boolean; children: ReactNode }) {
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

const bubbleText = { fontSize: 16, lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;

export function Bubble({ children }: { children: ReactNode }) {
  return <div style={{ background: 'var(--surface-2)', borderRadius: '4px 18px 18px 18px', padding: '12px 14px', ...bubbleText }}>{children}</div>;
}

export function OutgoingBubble({ children }: { children: ReactNode }) {
  return (
    <div style={{ alignSelf: 'flex-end', maxWidth: '82%', background: 'var(--chat-blue)', borderRadius: '18px 4px 18px 18px', padding: '12px 14px', ...bubbleText }}>
      {children}
    </div>
  );
}

export function SystemLine({ color = 'var(--text-4)', children }: { color?: string; children: ReactNode }) {
  return <div style={{ alignSelf: 'center', fontSize: 13, color, textAlign: 'center', lineHeight: 1.5 }}>{children}</div>;
}

/** Message box at the bottom of a chat. Without `onSend` it is a static mock-up. */
export function ChatComposer({
  onSend,
  disabled,
  prefill,
}: {
  onSend?: (text: string) => Promise<void> | void;
  disabled?: boolean;
  /** Put text in the box for editing; bump `n` to apply the same text again. */
  prefill?: { text: string; n: number };
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!prefill) return;
    setText(prefill.text);
    input.current?.focus();
  }, [prefill]);
  const canSend = !!onSend && !!text.trim() && !sending && !disabled;

  return (
    <form
      className="row"
      style={{ padding: '10px 14px 26px', borderTop: '1px solid var(--divider)', gap: 10 }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!canSend) return;
        setSending(true);
        try {
          await onSend!(text.trim());
          setText('');
        } finally {
          setSending(false);
        }
      }}
    >
      <label htmlFor="msg" className="visually-hidden">Message</label>
      <input
        id="msg"
        ref={input}
        placeholder="Message"
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={disabled}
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
      {onSend && text.trim() ? (
        <button type="submit" aria-label="Send" disabled={!canSend} className="icon-btn" style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--chat-blue)', opacity: sending ? 0.6 : 1 }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      ) : (
        <button type="button" aria-label="Speak" className="icon-btn" style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--chat-blue)' }}>
          <MicIcon size={22} />
        </button>
      )}
    </form>
  );
}

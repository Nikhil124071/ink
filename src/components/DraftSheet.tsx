import { useState } from 'react';
import { Button } from './ui';
import { MicIcon } from './icons';

/** Bottom sheet with AI-written reply drafts: pick one, then send. */
export function DraftSheet({
  title,
  drafts,
  note,
  loading,
  error,
  onSend,
  onEdit,
  onClose,
}: {
  title: string;
  drafts: string[];
  /** Shown under the title, e.g. "Built-in rules: AI is paused until approval". */
  note?: string | null;
  loading?: boolean;
  error?: string | null;
  onSend: (text: string) => Promise<void> | void;
  /** When given, drafts with blanks like [time] go to the message box instead of being sent. */
  onEdit?: (text: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(0);
  const [sending, setSending] = useState(false);
  const text = drafts[draft];
  const hasBlank = !!onEdit && !!text && /\[[^\]]+\]/.test(text);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={(e) => e.stopPropagation()}>
        <div id="sheet-title" style={{ fontSize: 20, fontWeight: 700 }}>{title}</div>
        <div className="muted" style={{ fontSize: 15 }}>
          {loading ? 'Reading the chat…' : 'Suggested replies. Pick one or speak your own.'}
        </div>
        {note && !loading && <div style={{ fontSize: 13, color: 'var(--warn-text)' }}>{note}</div>}
        {error && <div style={{ fontSize: 15, color: 'var(--red-text)' }}>{error}</div>}
        {loading &&
          [0, 1, 2].map((i) => (
            <div key={i} className="option" aria-hidden="true" style={{ borderRadius: 16, borderColor: 'var(--border-strong)', height: 74, opacity: 0.4 }} />
          ))}
        {!loading &&
          drafts.map((t, i) => (
            <button
              key={i}
              type="button"
              className="option"
              aria-pressed={draft === i}
              onClick={() => setDraft(i)}
              style={{ borderRadius: 16, borderColor: draft === i ? undefined : 'var(--border-strong)' }}
            >
              {t}
            </button>
          ))}
        <div className="row" style={{ gap: 10 }}>
          <button
            type="button"
            aria-label="Speak a message"
            className="icon-btn"
            style={{ width: 54, height: 54, borderRadius: '50%', border: '1.5px solid var(--border-button)' }}
          >
            <MicIcon size={22} />
          </button>
          <Button
            className="grow"
            disabled={!text || loading || sending}
            onClick={async () => {
              if (hasBlank) return onEdit!(text);
              setSending(true);
              try {
                await onSend(text);
              } finally {
                setSending(false);
              }
            }}
          >
            {sending ? 'Sending…' : hasBlank ? 'Fill in the blank' : 'Send to client'}
          </Button>
        </div>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

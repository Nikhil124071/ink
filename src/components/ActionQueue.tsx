/**
 * The caller's prioritised action queue (Action Centre). Each action says what is wrong, what to
 * do next, by when, why (evidence) and the impact. Closing an action asks what was done.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useApiData } from '../api/ApiProvider';
import { inr } from '../api/types';
import { paths } from '../routes';
import { Button, Card, Notice, SampleBadge, Tag, type Tone } from './ui';

export type ActionItem = {
  id: string;
  category: string;
  categoryLabel: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  nextAction: string;
  dueAt: string | null;
  overdue: boolean;
  evidence: string[];
  operationalImpact: string | null;
  revenueImpact: number | null;
  status: string;
  designId: string | null;
  studioCode: string;
  dataSource: string;
};

const SEV: Record<ActionItem['severity'], [string, Tone]> = { critical: ['Act now', 'red'], high: ['Today', 'red'], medium: ['Soon', 'orange'], low: ['Later', 'neutral'] };

export function dueLabel(iso: string | null, overdue: boolean) {
  if (!iso) return '';
  const ms = Date.parse(iso) - Date.now();
  const h = Math.round(Math.abs(ms) / 3_600_000);
  const span = h >= 48 ? `${Math.round(h / 24)} days` : h >= 1 ? `${h} h` : `${Math.max(1, Math.round(Math.abs(ms) / 60_000))} min`;
  return overdue || ms < 0 ? `${span} overdue` : `due in ${span}`;
}

export function ActionQueue({ query = '', limit, emptyText = 'Nothing needs you right now.' }: { query?: string; limit?: number; emptyText?: string }) {
  const { call } = useApi();
  const list = useApiData<ActionItem[]>(`actions${query ? `?${query}` : ''}`);
  const [open, setOpen] = useState<string | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const items = (list.data ?? []).slice(0, limit ?? 100);
  const act = (id: string, body: unknown) =>
    call(`actions/${id}`, { method: 'PATCH', body }).then(
      () => (list.reload(), setClosing(null), setNote(''), setErr(null)),
      (e: Error) => setErr(e.message),
    );

  if (list.loading && !list.data) return <div className="muted" role="status">Loading actions…</div>;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {list.error && <Notice>{list.error}</Notice>}
      {err && <Notice>{err}</Notice>}
      {items.some((a) => a.dataSource !== 'live') && <SampleBadge>SIMULATED records · actions are real, the data behind them is not</SampleBadge>}
      {list.data && items.length === 0 && <div className="muted">{emptyText}</div>}
      {items.map((a) => {
        const [word, tone] = SEV[a.severity];
        return (
          <Card key={a.id} className="stack" style={{ gap: 8, padding: '14px 16px' }}>
            <div className="row row--between" style={{ gap: 8 }}>
              <Tag tone={tone}>{word}</Tag>
              <span className="muted" style={{ fontSize: 13, color: a.overdue ? 'var(--red-text)' : undefined }}>{dueLabel(a.dueAt, a.overdue)}</span>
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.3 }}>{a.title}</div>
            <div style={{ fontSize: 15, color: 'var(--text-2)' }}>
              <strong style={{ color: 'var(--text)' }}>Next:</strong> {a.nextAction}
            </div>
            <div className="muted" style={{ fontSize: 13 }}>
              {a.categoryLabel} · {a.id}
              {a.revenueImpact ? ` · ${inr(a.revenueImpact)} at stake` : ''}
            </div>
            {open === a.id && (
              <div className="stack" style={{ gap: 4, fontSize: 14, color: 'var(--text-2)' }}>
                {a.evidence.map((e) => (
                  <div key={e}>• {e}</div>
                ))}
                {a.operationalImpact && <div className="muted">Impact: {a.operationalImpact}</div>}
              </div>
            )}
            {closing === a.id ? (
              <div className="stack" style={{ gap: 8 }}>
                <label htmlFor={`note-${a.id}`} style={{ fontSize: 14, fontWeight: 600 }}>What did you do?</label>
                <input id={`note-${a.id}`} className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Replied and shared the draft" />
                <div className="row" style={{ gap: 8 }}>
                  <Button variant="success" size="md" disabled={note.trim().length < 3} onClick={() => act(a.id, { status: 'resolved', note })}>Mark done</Button>
                  <Button variant="ghost" size="md" onClick={() => setClosing(null)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {a.designId && (
                  <Link to={paths.design(a.designId)} className="btn btn--outline btn--md">Open design</Link>
                )}
                {a.status === 'open' && <Button variant="outline" size="md" onClick={() => act(a.id, { status: 'in_progress' })}>I'm on it</Button>}
                <Button variant="outline" size="md" onClick={() => setClosing(a.id)}>Done</Button>
                <Button variant="ghost" size="md" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? 'Hide why' : 'Why?'}</Button>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

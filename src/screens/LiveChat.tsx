import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Bubble, ChatComposer, ChatHeader, IncomingMessage, OutgoingBubble, SystemLine } from '../components/chat';
import { ConnectGoogleChat } from '../components/ConnectGoogleChat';
import { Notice, PhoneScreen, ScrollArea, Tag, type Tone } from '../components/ui';
import { DraftSheet } from '../components/DraftSheet';
import { AiUnavailable, getAssist, type Assist } from '../google/assistApi';
import { FileIcon } from '../components/icons';
import { getSpace, listMessages, sendMessage, spaceUrl, type ChatMessage, type ChatSpace } from '../google/chatApi';
import { isAuthError, useGoogleChat } from '../google/GoogleChatProvider';
import { getNames } from '../google/peopleApi';

const POLL_MS = 8000;

const moodTone: Record<string, Tone> = { Happy: 'green', Satisfied: 'green', Neutral: 'neutral', Frustrated: 'orange', Critical: 'red' };

function time(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function MessageBody({ m }: { m: ChatMessage }) {
  return (
    <>
      {m.text || (m.attachment?.length ? '' : '(message without text)')}
      {m.attachment?.map((a, i) => (
        <div key={i} className="row" style={{ fontSize: 14, fontWeight: 600, marginTop: m.text ? 8 : 0, gap: 8 }}>
          <FileIcon size={18} />
          {a.contentName ?? 'Attachment'}
        </div>
      ))}
    </>
  );
}

/** A real Google Chat space, read and written with the signed-in user's account. */
export default function LiveChat() {
  const { spaceId = '' } = useParams();
  const spaceName = `spaces/${spaceId}`;
  const { token, me, disconnect } = useGoogleChat();
  const [space, setSpace] = useState<ChatSpace | null>(null);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const bottom = useRef<HTMLDivElement>(null);

  // AI: mood + reply drafts from /api/assist. Recomputed only when a new message arrives.
  const [ai, setAi] = useState<{ for: string; data?: Assist; error?: string; loading: boolean } | null>(null);
  const [aiOff, setAiOff] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [prefill, setPrefill] = useState<{ text: string; n: number }>();
  const lastName = messages?.at(-1)?.name ?? '';

  const runAssist = useCallback(async () => {
    if (!token || aiOff || !lastName) return;
    setAi({ for: lastName, loading: true });
    try {
      setAi({ for: lastName, data: await getAssist(token, spaceName), loading: false });
    } catch (e) {
      if (e instanceof AiUnavailable) setAiOff(true);
      else if (isAuthError(e)) disconnect();
      setAi({ for: lastName, error: (e as Error).message, loading: false });
    }
  }, [token, aiOff, lastName, spaceName, disconnect]);

  useEffect(() => {
    // Read the mood once when the chat opens.
    if (lastName && !ai) runAssist();
  }, [lastName, ai, runAssist]);

  const openSheet = () => {
    setSheet(true);
    if (!ai || (ai.for !== lastName && !ai.loading)) runAssist();
  };
  const mood = ai?.data?.mood;

  useEffect(() => {
    if (!token || !messages) return;
    const ids = messages.map((m) => m.sender?.name).filter((n): n is string => !!n);
    getNames(token, ids).then(setNames);
  }, [token, messages]);

  const handle = useCallback(
    (e: unknown) => {
      if (isAuthError(e)) disconnect();
      else setError((e as Error).message);
    },
    [disconnect],
  );

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      setMessages(await listMessages(token, spaceName));
      setError(null);
    } catch (e) {
      handle(e);
    }
  }, [token, spaceName, handle]);

  useEffect(() => {
    if (!token) return;
    getSpace(token, spaceName).then(setSpace, handle);
    refresh();
    const id = setInterval(() => document.visibilityState === 'visible' && refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [token, spaceName, refresh, handle]);

  const count = messages?.length ?? 0;
  useEffect(() => {
    // Block body on purpose: newer browsers return a Promise from scrollIntoView,
    // and React would try to call it as an effect cleanup.
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [count]);

  const members = space?.membershipCount?.joinedDirectHumanUserCount;
  return (
    <PhoneScreen>
      <ChatHeader title={space?.displayName ?? 'Google Chat'} sub={`Google Chat space${members ? ` · ${members} members` : ''}`}>
        {mood && (
          <span title={mood.reason}>
            <Tag tone={moodTone[mood.label] ?? 'neutral'}>{mood.label}</Tag>
          </span>
        )}
        <a href={spaceUrl(spaceName)} target="_blank" rel="noreferrer" className="role-pill" style={{ fontSize: 13, height: 32, padding: '0 12px' }}>
          Open
        </a>
      </ChatHeader>

      <ScrollArea style={{ padding: 16, gap: 12 }}>
        {!token ? (
          <ConnectGoogleChat />
        ) : messages === null ? (
          <SystemLine>{error ?? 'Loading messages…'}</SystemLine>
        ) : (
          <>
            {messages.length === 0 && <SystemLine>No messages yet. Say hello.</SystemLine>}
            {messages.map((m) => {
              const mine = !!me && m.sender?.name === me;
              if (mine)
                return (
                  <div key={m.name} className="stack" style={{ gap: 4 }}>
                    <OutgoingBubble>
                      <MessageBody m={m} />
                    </OutgoingBubble>
                    <div style={{ alignSelf: 'flex-end', fontSize: 12, color: 'var(--text-4)' }}>You · {time(m.createTime)}</div>
                  </div>
                );
              const bot = m.sender?.type === 'BOT';
              return (
                <IncomingMessage key={m.name} ai={bot} author={`${m.sender?.displayName || (m.sender?.name && names.get(m.sender.name)) || (bot ? 'Chat app' : 'Member')} · ${time(m.createTime)}`}>
                  <Bubble>
                    <MessageBody m={m} />
                  </Bubble>
                </IncomingMessage>
              );
            })}
            {error && <SystemLine color="var(--red-text)">{error}</SystemLine>}
          </>
        )}
        {mood && (mood.label === 'Frustrated' || mood.label === 'Critical') && (
          <Notice style={{ fontSize: 13, lineHeight: 1.45, padding: '10px 12px' }}>
            Only the team sees this · {ai?.data?.provider === 'rules' ? 'Built-in rules read' : 'AI reads'} the client as {mood.label.toLowerCase()} ({mood.score}/100): {mood.reason}
          </Notice>
        )}
        <div ref={bottom} />
      </ScrollArea>

      {token && !aiOff && messages && messages.length > 0 && (
        <div className="row" style={{ padding: '0 14px 8px' }}>
          <button type="button" className="chip chip--sm" onClick={openSheet} style={{ gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, background: 'var(--ai-bg)', color: 'var(--ai-text)', padding: '2px 7px', borderRadius: 6 }}>AI</span>
            Suggest a reply
          </button>
        </div>
      )}

      {sheet && (
        <DraftSheet
          title={`Reply in ${space?.displayName ?? 'this chat'}`}
          drafts={ai?.data?.drafts ?? []}
          note={ai?.data?.note}
          loading={!!ai?.loading}
          error={ai?.error}
          onClose={() => setSheet(false)}
          onEdit={(text) => {
            setPrefill((p) => ({ text, n: (p?.n ?? 0) + 1 }));
            setSheet(false);
          }}
          onSend={async (text) => {
            try {
              const m = await sendMessage(token!, spaceName, text);
              setMessages((prev) => [...(prev ?? []), m]);
              setSheet(false);
            } catch (e) {
              handle(e);
            }
          }}
        />
      )}

      <ChatComposer
        prefill={prefill}
        disabled={!token}
        onSend={async (text) => {
          try {
            const m = await sendMessage(token!, spaceName, text);
            setMessages((prev) => [...(prev ?? []), m]);
          } catch (e) {
            handle(e);
            throw e;
          }
        }}
      />
    </PhoneScreen>
  );
}

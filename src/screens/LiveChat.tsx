import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Bubble, ChatComposer, ChatHeader, IncomingMessage, OutgoingBubble, SystemLine } from '../components/chat';
import { ConnectGoogleChat } from '../components/ConnectGoogleChat';
import { PhoneScreen, ScrollArea } from '../components/ui';
import { FileIcon } from '../components/icons';
import { getSpace, listMessages, sendMessage, spaceUrl, type ChatMessage, type ChatSpace } from '../google/chatApi';
import { isAuthError, useGoogleChat } from '../google/GoogleChatProvider';
import { getNames } from '../google/peopleApi';

const POLL_MS = 8000;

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
        <div ref={bottom} />
      </ScrollArea>

      <ChatComposer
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

-- R2: Chat monitoring state (was: Chat_Sync, ChatIdentity tabs).
alter table chat_sync add column if not exists last_message_name text;      -- dedupe at the checkpoint boundary
alter table chat_sync add column if not exists messages_seen int not null default 0;
alter table chat_sync add column if not exists failures int not null default 0;

create table if not exists chat_identities (                                   -- was: ChatIdentity
  chat_user_id text primary key,                                               -- users/{id}
  kind text not null check (kind in ('staff','client','app')),
  user_id uuid references users(id),
  resolved_at timestamptz not null default now()
);

begin;

-- Keep a tombstone so Realtime UPDATE is membership-filtered and stale history
-- cannot resurrect an unsent message. Previously captured private backups are retained.
alter table public.chat_messages
  add column if not exists unsent_at timestamptz;

alter table public.chat_messages
  add constraint chat_messages_unsent_redacted
  check (unsent_at is null or (body = '' and message_type = 'text' and code_language is null));

create index if not exists chat_messages_unsent_idx
  on public.chat_messages(conversation_id, created_at)
  where unsent_at is not null;

comment on column public.chat_messages.unsent_at is
  'Sender unsent timestamp; content is redacted and attachments must not be served by chat APIs.';

commit;

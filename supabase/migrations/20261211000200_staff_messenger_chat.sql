begin;

create schema if not exists private;
revoke all on schema private from public, anon;

create table if not exists public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('direct', 'group')),
  title text,
  direct_key text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  constraint chat_conversation_title_length check (title is null or char_length(title) <= 120),
  constraint chat_conversation_direct_key_kind check (
    (kind = 'direct' and direct_key is not null and title is null)
    or (kind = 'group' and direct_key is null)
  )
);

create unique index if not exists chat_conversations_direct_key_uidx
  on public.chat_conversations(direct_key)
  where direct_key is not null;
create index if not exists chat_conversations_activity_idx
  on public.chat_conversations(last_message_at desc);

create table if not exists public.chat_participants (
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists chat_participants_user_idx
  on public.chat_participants(user_id, conversation_id);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  body text not null default '',
  message_type text not null default 'text' check (message_type in ('text', 'code')),
  code_language text,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  constraint chat_message_body_length check (char_length(body) <= 20000),
  constraint chat_message_language_length check (code_language is null or char_length(code_language) <= 40)
);
create index if not exists chat_messages_conversation_created_idx
  on public.chat_messages(conversation_id, created_at desc);
create index if not exists chat_messages_sender_created_idx
  on public.chat_messages(sender_id, created_at desc);

create table if not exists public.chat_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  uploaded_by uuid references auth.users(id) on delete set null,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  kind text not null check (kind in ('image', 'file', 'code')),
  created_at timestamptz not null default now(),
  constraint chat_attachment_filename_length check (char_length(file_name) between 1 and 255),
  constraint chat_attachment_mime_length check (char_length(mime_type) between 1 and 160)
);
create index if not exists chat_attachments_message_idx
  on public.chat_attachments(message_id, created_at);

alter table public.chat_conversations enable row level security;
alter table public.chat_participants enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_attachments enable row level security;

-- The chat API uses the server-side service role. Browser clients may only
-- receive message INSERT events through Realtime, filtered by this SELECT policy.
revoke all on public.chat_conversations from public, anon, authenticated;
revoke all on public.chat_participants from public, anon, authenticated;
revoke all on public.chat_messages from public, anon, authenticated;
revoke all on public.chat_attachments from public, anon, authenticated;
grant all on public.chat_conversations to service_role;
grant all on public.chat_participants to service_role;
grant all on public.chat_messages to service_role;
grant all on public.chat_attachments to service_role;
grant select on public.chat_messages to authenticated;

create or replace function private.is_staff_chat_eligible()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select
    coalesce(
      (select p.active from public.profiles p where p.id = (select auth.uid())),
      false
    )
    and (
      exists (
        select 1
        from public.user_roles ur
        where ur.user_id = (select auth.uid())
          and ur.role::text in (
            'super_administrator',
            'finance_head',
            'finance_reviewer',
            'department_approver'
          )
      )
      or exists (
        select 1
        from public.it_administrators ia
        where ia.user_id = (select auth.uid())
          and ia.active
      )
    );
$function$;

create or replace function private.is_staff_chat_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.is_staff_chat_eligible()
    and exists (
      select 1
      from public.chat_participants cp
      where cp.conversation_id = p_conversation_id
        and cp.user_id = (select auth.uid())
    );
$function$;

revoke all on function private.is_staff_chat_eligible() from public, anon;
revoke all on function private.is_staff_chat_member(uuid) from public, anon;
grant usage on schema private to authenticated, service_role;
grant execute on function private.is_staff_chat_eligible() to authenticated, service_role;
grant execute on function private.is_staff_chat_member(uuid) to authenticated, service_role;

drop policy if exists chat_messages_read_members on public.chat_messages;
create policy chat_messages_read_members
  on public.chat_messages
  for select
  to authenticated
  using ((select private.is_staff_chat_member(conversation_id)));

-- Private file bucket: uploads are limited to the eligible sender's own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'staff-chat-files',
  'staff-chat-files',
  false,
  20971520,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.ms-excel',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv',
    'text/markdown',
    'text/javascript',
    'application/javascript',
    'application/json',
    'application/sql',
    'text/html',
    'text/css',
    'application/xml',
    'text/xml',
    'application/zip'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists staff_chat_upload_own_files on storage.objects;
create policy staff_chat_upload_own_files
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'staff-chat-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select private.is_staff_chat_eligible())
  );

-- Private typing broadcasts are restricted to conversation members.
-- Private channels are also required in the client configuration.
drop policy if exists staff_chat_typing_receive on realtime.messages;
create policy staff_chat_typing_receive
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and (select private.is_staff_chat_member(
      case
        when realtime.topic() ~ '^chat:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:typing
do $publication$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'chat_messages'
     ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
end;
$publication$;

comment on table public.chat_conversations is
  'Direct and group staff conversations. All reads and writes are performed by the authenticated server chat API.';
comment on table public.chat_participants is
  'Conversation membership and per-user read cursors for the restricted staff messenger.';
comment on table public.chat_messages is
  'Persistent staff messages. Authenticated clients have SELECT only for Realtime, gated by conversation membership.';
comment on table public.chat_attachments is
  'Private staff chat file metadata. Files are stored in the private staff-chat-files bucket.';

commit;


          then split_part(realtime.topic(), ':', 2)::uuid
        else null
      end
    ))
  );

drop policy if exists staff_chat_typing_send on realtime.messages;
create policy staff_chat_typing_send
  on realtime.messages
  for insert
  to authenticated
  with check (
    extension = 'broadcast'
    and (select private.is_staff_chat_member(
      case
        when realtime.topic() ~ '^chat:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:typing
do $publication$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'chat_messages'
     ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
end;
$publication$;

comment on table public.chat_conversations is
  'Direct and group staff conversations. All reads and writes are performed by the authenticated server chat API.';
comment on table public.chat_participants is
  'Conversation membership and per-user read cursors for the restricted staff messenger.';
comment on table public.chat_messages is
  'Persistent staff messages. Authenticated clients have SELECT only for Realtime, gated by conversation membership.';
comment on table public.chat_attachments is
  'Private staff chat file metadata. Files are stored in the private staff-chat-files bucket.';

commit;


          then split_part(realtime.topic(), ':', 2)::uuid
        else null
      end
    ))
  );

-- Realtime Postgres Changes publishes only rows visible under chat_messages RLS.
do $publication$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'chat_messages'
     ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
end;
$publication$;

comment on table public.chat_conversations is
  'Direct and group staff conversations. All reads and writes are performed by the authenticated server chat API.';
comment on table public.chat_participants is
  'Conversation membership and per-user read cursors for the restricted staff messenger.';
comment on table public.chat_messages is
  'Persistent staff messages. Authenticated clients have SELECT only for Realtime, gated by conversation membership.';
comment on table public.chat_attachments is
  'Private staff chat file metadata. Files are stored in the private staff-chat-files bucket.';

commit;


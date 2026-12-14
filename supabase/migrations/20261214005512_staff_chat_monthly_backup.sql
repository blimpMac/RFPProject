begin;

create table private.staff_chat_backup_runs (
  backup_month date primary key,
  captured_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz
);
create table private.staff_chat_backup_rows (
  backup_month date not null references private.staff_chat_backup_runs(backup_month),
  source_table text not null check (source_table in ('chat_conversations','chat_participants','chat_messages','chat_attachments')),
  row_key text not null,
  payload jsonb not null,
  primary key (backup_month, source_table, row_key)
);
create table private.staff_chat_backup_objects (
  attachment_id uuid primary key,
  source_path text not null,
  size_bytes bigint not null check (size_bytes > 0),
  copied_at timestamptz,
  last_attempt_at timestamptz,
  attempts integer not null default 0
);
alter table private.staff_chat_backup_runs enable row level security;
alter table private.staff_chat_backup_rows enable row level security;
alter table private.staff_chat_backup_objects enable row level security;
revoke all on private.staff_chat_backup_runs, private.staff_chat_backup_rows, private.staff_chat_backup_objects from public, anon, authenticated;
grant select, insert, update on private.staff_chat_backup_runs, private.staff_chat_backup_rows, private.staff_chat_backup_objects to service_role;

insert into storage.buckets (id, name, public, file_size_limit)
values ('staff-chat-backups','staff-chat-backups',false,20971520)
on conflict (id) do update set public=false, file_size_limit=excluded.file_size_limit;

-- All four tables are read in one statement/MVCC snapshot; monthly snapshots
-- never overwrite prior months and do not depend on live chat foreign keys.
create function private.capture_staff_chat_backup()
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_month date := date_trunc('month', timezone('Asia/Manila', now()))::date;
begin
  perform pg_advisory_xact_lock(862314769);
  insert into private.staff_chat_backup_runs(backup_month) values (v_month)
    on conflict do nothing;
  if not found then return; end if;

  insert into private.staff_chat_backup_rows(backup_month,source_table,row_key,payload)
    select v_month,'chat_conversations',c.id::text,to_jsonb(c) from public.chat_conversations c
    union all select v_month,'chat_participants',p.conversation_id::text||':'||p.user_id::text,to_jsonb(p) from public.chat_participants p
    union all select v_month,'chat_messages',m.id::text,to_jsonb(m) from public.chat_messages m
    union all select v_month,'chat_attachments',a.id::text,to_jsonb(a) from public.chat_attachments a;

  insert into private.staff_chat_backup_objects(attachment_id,source_path,size_bytes)
    select row_key::uuid,payload->>'storage_path',(payload->>'size_bytes')::bigint
    from private.staff_chat_backup_rows
    where backup_month=v_month and source_table='chat_attachments'
    on conflict (attachment_id) do nothing;

  update private.staff_chat_backup_runs r set completed_at=clock_timestamp()
    where r.backup_month=v_month and not exists (
      select 1 from private.staff_chat_backup_rows b
      join private.staff_chat_backup_objects o on o.attachment_id=case when b.source_table='chat_attachments' then b.row_key::uuid end
      where b.backup_month=r.backup_month and b.source_table='chat_attachments'
        and o.copied_at is null
    );
end;
$$;
revoke all on function private.capture_staff_chat_backup() from public, anon, authenticated;
grant execute on function private.capture_staff_chat_backup() to service_role;

-- A bounded service-role-only queue claims work for the Vercel maintenance job.
-- Failed/interrupted copies become eligible again after ten minutes.
create function public.staff_chat_backup_claim(p_limit integer default 25)
returns table(attachment_id uuid, source_path text, backup_path text, size_bytes bigint)
language sql security invoker set search_path = '' as $$
  with pending as (
    select o.attachment_id from private.staff_chat_backup_objects o
    where o.copied_at is null and (o.last_attempt_at is null or o.last_attempt_at < now()-interval '10 minutes')
    order by o.last_attempt_at nulls first,o.attachment_id
    limit greatest(1,least(coalesce(p_limit,25),100)) for update skip locked
  ), claimed as (
    update private.staff_chat_backup_objects o set last_attempt_at=clock_timestamp(),attempts=o.attempts+1
    from pending p where o.attachment_id=p.attachment_id
    returning o.attachment_id,o.source_path,o.size_bytes
  )
  select c.attachment_id,c.source_path,'attachments/'||c.attachment_id::text,c.size_bytes from claimed c
$$;
revoke all on function public.staff_chat_backup_claim(integer) from public, anon, authenticated;
grant execute on function public.staff_chat_backup_claim(integer) to service_role;

-- Only mark a file copied when the actual private Storage object exists and
-- its byte size matches. Repeated calls are safe after an interrupted run.
create function public.staff_chat_backup_mark_copied(p_attachment_id uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update private.staff_chat_backup_objects o set copied_at=coalesce(o.copied_at,clock_timestamp())
    where o.attachment_id=p_attachment_id and exists (
      select 1 from storage.objects s where s.bucket_id='staff-chat-backups'
      and s.name='attachments/'||o.attachment_id::text
      and s.metadata->>'size'=o.size_bytes::text
    );
  if not found then return false; end if;
  update private.staff_chat_backup_runs r set completed_at=clock_timestamp()
    where r.completed_at is null and not exists (
      select 1 from private.staff_chat_backup_rows b
      join private.staff_chat_backup_objects o on o.attachment_id=case when b.source_table='chat_attachments' then b.row_key::uuid end
      where b.backup_month=r.backup_month and b.source_table='chat_attachments'
        and o.copied_at is null
    );
  return true;
end;
$$;
revoke all on function public.staff_chat_backup_mark_copied(uuid) from public, anon, authenticated;
grant execute on function public.staff_chat_backup_mark_copied(uuid) to service_role;

-- Check each day for a new calendar month (Manila time). A failed snapshot
-- retries next day. No old backup or live chat is deleted.
select cron.schedule('staff-chat-monthly-snapshot','10 0 * * *','select private.capture_staff_chat_backup();');
select private.capture_staff_chat_backup();

commit;

begin;
select plan(25);

select ok(not has_function_privilege('authenticated','public.send_staff_chat_message(uuid,uuid,uuid,text,text,text,jsonb)','execute'),'staff must send via the membership-checked API');
select ok(not has_function_privilege('anon','public.send_staff_chat_message(uuid,uuid,uuid,text,text,text,jsonb)','execute'),'anonymous users cannot send messages');

select has_table('public', 'chat_conversations', 'chat conversations table exists');
select has_table('public', 'chat_participants', 'chat participants table exists');
select has_table('public', 'chat_messages', 'chat messages table exists');
select has_table('public', 'chat_attachments', 'chat attachments table exists');

select ok(
  (select bool_and(relrowsecurity) from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relname in ('chat_conversations','chat_participants','chat_messages','chat_attachments')),
  'all chat tables have row-level security enabled'
);
select ok(not has_table_privilege('anon','public.chat_messages','SELECT'),'anonymous users cannot read chat messages');
select ok(not has_table_privilege('authenticated','public.chat_messages','INSERT'),'browser clients cannot insert chat messages');
select ok(has_table_privilege('authenticated','public.chat_messages','SELECT'),'authenticated users can receive RLS-filtered Realtime message events');
select ok(not has_table_privilege('authenticated','public.chat_conversations','SELECT'),'conversation metadata is available only through the authenticated chat API');
select ok(not has_table_privilege('authenticated','public.chat_participants','SELECT'),'participant lists are available only through the authenticated chat API');
select ok(not has_table_privilege('authenticated','public.chat_attachments','SELECT'),'attachment metadata is available only through the authenticated chat API');
select ok(has_table_privilege('service_role','public.chat_messages','SELECT'),'service role retains chat message access');

select has_function('private','is_staff_chat_eligible',array[]::text[],'staff chat eligibility helper exists');
select has_function('private','is_staff_chat_member',array['uuid'],'conversation membership helper exists');
select ok(
  (select prosecdef from pg_proc where oid='private.is_staff_chat_eligible()'::regprocedure),
  'eligibility helper is SECURITY DEFINER'
);
select ok(
  (select prosecdef from pg_proc where oid='private.is_staff_chat_member(uuid)'::regprocedure),
  'membership helper is SECURITY DEFINER'
);
select ok(has_schema_privilege('authenticated','private','USAGE'),'authenticated RLS can use private chat helpers');
select ok(has_function_privilege('authenticated','private.is_staff_chat_member(uuid)','EXECUTE'),'authenticated users can execute the membership predicate used by RLS');

select ok(
  exists(select 1 from storage.buckets where id='staff-chat-files' and public=false and file_size_limit=20971520),
  'staff chat storage bucket is private and capped at 20 MB per file'
);
select ok(
  exists(select 1 from pg_policies where schemaname='storage' and tablename='objects'
    and policyname='staff_chat_upload_own_files' and cmd='INSERT' and 'authenticated'=any(roles)),
  'chat uploads have an authenticated own-folder policy'
);
select ok(
  exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='chat_messages'),
  'chat messages are included in Supabase Realtime publication'
);

select ok(
  exists (
    select 1 from pg_policies
    where schemaname='realtime' and tablename='messages'
      and policyname='staff_chat_typing_receive' and cmd='SELECT'
      and 'authenticated'=any(roles)
  ),
  'private typing broadcasts can only be received by conversation members'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname='realtime' and tablename='messages'
      and policyname='staff_chat_typing_send' and cmd='INSERT'
      and 'authenticated'=any(roles)
  ),
  'private typing broadcasts can only be sent by conversation members'
);

select * from finish();
rollback;

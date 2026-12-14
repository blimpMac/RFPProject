begin;
select plan(16);

select has_table('private','staff_chat_backup_runs','monthly backup manifest exists');
select has_table('private','staff_chat_backup_rows','private snapshot rows exist');
select has_table('private','staff_chat_backup_objects','attachment copy queue exists');
select ok(not has_table_privilege('anon','private.staff_chat_backup_rows','SELECT'),'anonymous cannot read backup');
select ok(not has_table_privilege('authenticated','private.staff_chat_backup_rows','SELECT'),'staff cannot read backup directly');
select ok(not has_function_privilege('authenticated','public.staff_chat_backup_claim(integer)','EXECUTE'),'staff cannot claim attachment backups');
select ok(not has_function_privilege('anon','public.staff_chat_backup_mark_copied(uuid)','EXECUTE'),'anonymous cannot mark files copied');
select ok(has_function_privilege('service_role','public.staff_chat_backup_claim(integer)','EXECUTE'),'service role can claim backups');
select ok(exists(select 1 from storage.buckets where id='staff-chat-backups' and not public),'backup bucket is private');
select ok(exists(select 1 from cron.job where jobname='staff-chat-monthly-snapshot' and active),'monthly snapshot schedule is enabled');

-- Local test fixtures only. Rollback leaves no chat, queue or backup changes.
delete from private.staff_chat_backup_rows
where backup_month=date_trunc('month',timezone('Asia/Manila',now()))::date;
delete from private.staff_chat_backup_runs
where backup_month=date_trunc('month',timezone('Asia/Manila',now()))::date;
insert into public.chat_conversations(id,kind,title)
values ('bf000000-0000-4000-8000-000000000001','group','Backup fixture');
insert into public.chat_messages(id,conversation_id,body)
values ('bf000000-0000-4000-8000-000000000002','bf000000-0000-4000-8000-000000000001','Backup fixture message');
insert into public.chat_attachments(id,message_id,storage_path,file_name,mime_type,size_bytes,kind)
values ('bf000000-0000-4000-8000-000000000003','bf000000-0000-4000-8000-000000000002','fixture/test.txt','test.txt','text/plain',12,'file');
select private.capture_staff_chat_backup();
select is((select count(*) from private.staff_chat_backup_rows where row_key='bf000000-0000-4000-8000-000000000002'),1::bigint,'message captured');
select is((select count(*) from private.staff_chat_backup_rows where row_key='bf000000-0000-4000-8000-000000000003'),1::bigint,'attachment metadata captured');
select private.capture_staff_chat_backup();
select is((select count(*) from private.staff_chat_backup_rows where row_key='bf000000-0000-4000-8000-000000000002'),1::bigint,'capture is idempotent within the month');
select is((select count(*) from public.staff_chat_backup_claim(100) where attachment_id='bf000000-0000-4000-8000-000000000003'),1::bigint,'file is queued and claimed');
select ok(not public.staff_chat_backup_mark_copied('bf000000-0000-4000-8000-000000000003'),'missing storage bytes cannot be marked copied');
select ok((select completed_at is null from private.staff_chat_backup_runs where backup_month=date_trunc('month',timezone('Asia/Manila',now()))::date),'snapshot stays incomplete until file is verified');
select * from finish();
rollback;

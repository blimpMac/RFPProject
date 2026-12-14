begin;
select plan(5);

select has_column('public', 'chat_messages', 'unsent_at', 'unsent tombstone exists');
select ok(not has_table_privilege('authenticated','public.chat_messages','UPDATE'),'browser clients cannot unsend directly');
select ok(has_table_privilege('service_role','public.chat_messages','UPDATE'),'authorized server can update chat messages');
insert into public.chat_conversations(id,kind,title)
values ('bf100000-0000-4000-8000-000000000001','group','Unsend fixture');
insert into public.chat_messages(id,conversation_id,body,message_type,code_language)
values ('bf100000-0000-4000-8000-000000000002','bf100000-0000-4000-8000-000000000001','fixture','code','typescript');
select throws_ok(
  $$update public.chat_messages set unsent_at=now() where id='bf100000-0000-4000-8000-000000000002'$$,
  '23514', null, 'unsend cannot retain the original body or source code'
);
select lives_ok(
  $$update public.chat_messages set body='',message_type='text',code_language=null,unsent_at=now() where id='bf100000-0000-4000-8000-000000000002'$$,
  'a redacted tombstone can be stored'
);
select * from finish();
rollback;

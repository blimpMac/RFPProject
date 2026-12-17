-- Publish a chat INSERT only after its attachments and inbox activity are committed.
-- A repeated client message ID cannot remove files from the original message.
create function public.send_staff_chat_message(
  p_conversation_id uuid, p_sender_id uuid, p_message_id uuid,
  p_body text, p_message_type text, p_code_language text, p_files jsonb
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  msg public.chat_messages;
begin
  perform 1 from public.chat_participants
    where user_id = p_sender_id and conversation_id = p_conversation_id for share;
  if not found then
    raise exception 'Conversation not found' using errcode = '42501';
  end if;
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) > 10
     or (btrim(p_body) = '' and jsonb_array_length(p_files) = 0) then
    raise exception 'Invalid chat message';
  end if;
  insert into public.chat_messages(id,conversation_id,sender_id,body,message_type,code_language)
    values(coalesce(p_message_id,gen_random_uuid()),p_conversation_id,p_sender_id,p_body,p_message_type,p_code_language)
    on conflict (id) do nothing returning * into msg;
  if not found then
    select * into msg from public.chat_messages
      where id = p_message_id and sender_id = p_sender_id and conversation_id = p_conversation_id
        and unsent_at is null and body = p_body and message_type = p_message_type
        and code_language is not distinct from p_code_language;
    if not found or
       (select count(*) from public.chat_attachments where message_id = p_message_id) <> jsonb_array_length(p_files)
       or exists (select 1 from jsonb_array_elements(p_files) f
         where not exists (select 1 from public.chat_attachments a
           where a.message_id = p_message_id and a.storage_path = f->>'storage_path')) then
      raise exception 'Message ID already used' using errcode = '23505';
    end if;
  else
    insert into public.chat_attachments(message_id,uploaded_by,storage_path,file_name,mime_type,size_bytes,kind)
      select msg.id,p_sender_id,f.storage_path,f.file_name,f.mime_type,f.size_bytes,f.kind
      from jsonb_to_recordset(p_files) as f(storage_path text,file_name text,mime_type text,size_bytes bigint,kind text);
    update public.chat_conversations set
      last_message_at = greatest(last_message_at,msg.created_at),
      updated_at = greatest(updated_at,msg.created_at)
    where id = p_conversation_id;
  end if;
  return jsonb_build_object('messageId',msg.id,'createdAt',msg.created_at);
end $$;
revoke all on function public.send_staff_chat_message(uuid,uuid,uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.send_staff_chat_message(uuid,uuid,uuid,text,text,text,jsonb) to service_role;
notify pgrst, 'reload schema';

-- One authenticated round trip for text and code. Files stay on the verification API.
-- No new table privileges; the service-only writer still owns the transaction.
create function private.deliver_staff_chat_text(
  p_conversation_id uuid, p_message_id uuid, p_expected_user uuid,
  p_body text, p_kind text, p_language text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or actor is distinct from p_expected_user
     or not exists (
       select 1 from auth.sessions s join auth.users u on u.id = s.user_id
       where s.id = (auth.jwt()->>'session_id')::uuid and s.user_id = actor
         and (s.not_after is null or s.not_after > now())
         and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
     )
     or not private.is_staff_chat_member(p_conversation_id)
  then
    raise exception 'Conversation not available' using errcode = '42501';
  end if;
  if p_message_id is null or p_body is null or length(p_body) > 20000
     or p_body !~ '[^[:space:]]' or p_kind is null or p_kind not in ('text', 'code')
     or length(p_language) > 40 or (p_kind = 'text' and p_language is not null)
  then
    raise exception 'Invalid chat message' using errcode = '22023';
  end if;
  return public.send_staff_chat_message(
    p_conversation_id, actor, p_message_id, p_body, p_kind, nullif(btrim(p_language), ''), '[]'::jsonb
  );
end;
$$;
revoke all on function private.deliver_staff_chat_text(uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function private.deliver_staff_chat_text(uuid,uuid,uuid,text,text,text) to authenticated;

create function public.deliver_staff_chat_text(
  p_conversation_id uuid, p_message_id uuid, p_expected_user uuid,
  p_body text, p_kind text, p_language text
) returns jsonb
language sql security invoker set search_path = '' as $$
  select private.deliver_staff_chat_text(
    p_conversation_id, p_message_id, p_expected_user, p_body, p_kind, p_language
  );
$$;
revoke all on function public.deliver_staff_chat_text(uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.deliver_staff_chat_text(uuid,uuid,uuid,text,text,text) to authenticated;
notify pgrst, 'reload schema';

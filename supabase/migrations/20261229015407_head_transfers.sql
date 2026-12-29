-- Invitations are separate from request review credentials and account invitations.
create table private.head_transfers (
 id uuid primary key default gen_random_uuid(),
 assignment_id uuid not null, department text not null, department_key text not null,
 tier smallint not null, finance boolean not null, sender_id uuid not null,
 sender_email text not null, recipient text not null, recipient_id uuid,
 token_digest text unique not null, state text not null default 'Sending'
   check (state in ('Sending','Pending','Accepted','Declined','Replaced','Cancelled','Expired','Failed')),
 replaces uuid, created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '24 hours', ended_at timestamptz,
 check (sender_email<>recipient)
);
alter table private.head_transfers enable row level security;
revoke all on private.head_transfers from public,anon,authenticated,service_role;
create unique index one_pending_head_transfer on private.head_transfers(assignment_id) where state='Pending';
create index head_transfer_sender on private.head_transfers(sender_id,created_at desc);
create index head_transfer_recipient on private.head_transfers(recipient_id,created_at desc);

-- Only the server can call this function. The actor is taken from the verified session.
create function public.handle_head_transfer(
 p_action text, p_actor uuid default null, p_assignment uuid default null,
 p_recipient text default null, p_digest text default null, p_id uuid default null,
 p_links jsonb default '{}'::jsonb, p_hours int default 168
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 t private.head_transfers;
 h public.department_approving_heads;
 src public.profiles;
 dest public.profiles;
 who auth.users;
 is_fin boolean;
 fin_key text;
 old_id uuid;
 assignments jsonb;
 history jsonb;
 link jsonb;
 rec record;
 refreshed uuid[] := '{}';

begin
 select lower(coalesce(value->>'financeDepartment','Finance')) into fin_key
   from public.system_settings where key='submission_options';
 fin_key:=coalesce(fin_key,'finance');
 if p_action='list' then
   select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'department',s.department,'position',s.position,
    'finance',s.normalized_department=fin_key,
    'includesOther',s.normalized_department=fin_key and exists(
      select 1 from public.department_approving_heads o where o.user_id=p_actor and o.normalized_department='other'),
    'reviews',(select count(*) from public.rfp_requests r
      where (r.normalized_department=s.normalized_department or
        (s.normalized_department=fin_key and r.normalized_department='other' and exists(
          select 1 from public.department_approving_heads o where o.user_id=p_actor and o.normalized_department='other')))
        and coalesce(private.logistics_approval_position(r.department,r.amount),s.position)=s.position
        and r.final_status in ('Pending Department Approval','Returned to Department Approver'))
    ) order by s.department),'[]') into assignments
    from public.department_approving_heads s where s.user_id=p_actor and exists(
      select 1 from public.user_roles u where u.user_id=p_actor and
       ((u.role='super_administrator' and s.normalized_department=fin_key) or
        (u.role='department_approver' and s.normalized_department<>fin_key)));
   select coalesce(jsonb_agg(x),'[]') into history from (
     select id,assignment_id,department,tier,finance,sender_email,recipient,created_at,expires_at,ended_at,
       case when state='Pending' and expires_at<=now() then 'Expired' else state end as state
     from private.head_transfers where (sender_id=p_actor or (recipient_id=p_actor and state='Accepted'))
     and state<>'Sending' order by (state='Pending' and expires_at>now()) desc,created_at desc limit 100
   ) x;
   return jsonb_build_object('assignments',assignments,'history',history);
 end if;

 if p_action='prepare' then
   select * into h from public.department_approving_heads where id=p_assignment and user_id=p_actor for update;
   if not found then raise exception 'This assignment has changed.'; end if;
   is_fin:=h.normalized_department=fin_key;
   update private.head_transfers set state='Cancelled',ended_at=now()
     where assignment_id=h.id and state='Pending' and
       (sender_id<>p_actor or department_key<>h.normalized_department or tier<>h.position or
         sender_email is distinct from (select lower(email) from public.profiles where id=p_actor));
   update private.head_transfers set state='Expired',ended_at=expires_at where assignment_id=h.id
      and state='Pending' and expires_at<=now();
   select id into old_id from private.head_transfers where assignment_id=h.id and state='Pending';
   if old_id is distinct from p_id or exists(
     select 1 from private.head_transfers where assignment_id=h.id and state='Sending' and created_at>now()-interval '2 minutes'
   ) then raise exception 'A transfer is already in progress. Refresh your profile.'; end if;
   if old_id is not null and not exists(select 1 from private.head_transfers where id=old_id
     and sender_id=p_actor and recipient=p_recipient) then raise exception 'Cancel the pending invitation before changing recipient.'; end if;
   if (select count(*) from private.head_transfers where sender_id=p_actor and created_at>now()-interval '1 hour')>=8 then
      raise exception 'Invitation limit reached. Try again later.'; end if;
   t.sender_id:=p_actor; t.assignment_id:=h.id; t.finance:=is_fin; t.department_key:=h.normalized_department;
   t.tier:=h.position; t.department:=h.department; t.recipient:=lower(trim(p_recipient));
 else
   if p_action in ('inspect','accept','decline') then
     select * into t from private.head_transfers where token_digest=p_digest and state='Pending' and expires_at>now();
   elsif p_action in ('delivered','failed','cancel') then
     select * into t from private.head_transfers where id=p_id and sender_id=p_actor
       and state=case when p_action='cancel' then 'Pending' else 'Sending' end;
   else raise exception 'Invalid transfer action.'; end if;
   if t.id is null then raise exception 'This invitation is no longer valid.'; end if;
   select * into h from public.department_approving_heads where id=t.assignment_id for update;
   perform 1 from private.head_transfers where id=t.id and state=t.state and expires_at>clock_timestamp() for update;
   if not found then raise exception 'This invitation has expired or has already been used.'; end if;
   if p_action in ('cancel','failed','decline') then
      update private.head_transfers set state=case p_action when 'cancel' then 'Cancelled'
         when 'failed' then 'Failed' else 'Declined' end,ended_at=now() where id=t.id;
      return '{}'::jsonb;
   end if;
 end if;

 if h.user_id is distinct from t.sender_id or h.normalized_department is distinct from t.department_key
    or h.position is distinct from t.tier or (h.normalized_department=fin_key) is distinct from t.finance then
    raise exception 'The department assignment has changed.'; end if;
 select * into src from public.profiles where id=t.sender_id and active for update;
 if src.id is null or (t.sender_email is not null and lower(src.email)<>t.sender_email)
   or not exists(select 1 from auth.users u where u.id=src.id and lower(u.email)=lower(src.email)
     and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()))
   or exists(select 1 from public.it_administrators where user_id=src.id and active)
   then raise exception 'The current head must have an active, verified account.'; end if;
 perform 1 from public.user_roles u where u.user_id=src.id and
   ((t.finance and u.role='super_administrator') or (not t.finance and u.role='department_approver')) for update;
 if not found then raise exception 'Only the current head can transfer this role.'; end if;
 if t.recipient is null or t.recipient=lower(src.email) then raise exception 'Choose another work email.'; end if;
 select * into who from auth.users where lower(email)=t.recipient and deleted_at is null;
 if t.recipient_id is not null and t.recipient_id is distinct from who.id then raise exception 'The invited account changed.'; end if;
 if who.id is not null then
   if exists(select 1 from public.profiles other where lower(other.email)=t.recipient and other.id<>who.id) then
     raise exception 'This address has conflicting staff profiles. Contact IT.'; end if;
   select * into dest from public.profiles where id=who.id for update;
   if dest.id is null or dest.id=src.id or not dest.active or dest.protected_account or lower(dest.email)<>t.recipient
     or who.banned_until>now() or exists(select 1 from public.it_administrators where user_id=who.id and active)
     or exists(select 1 from public.user_roles where user_id=who.id and role in ('super_administrator','finance_head','administrator'))
     or exists(select 1 from public.department_approving_heads where user_id=who.id and
       (normalized_department=t.department_key or (t.finance and normalized_department='other')))
     then raise exception 'That account is inactive, protected or already holds a conflicting assignment.'; end if;
   if exists(select 1 from public.user_roles where user_id=who.id and role='finance_reviewer') then
     if not t.finance then raise exception 'Finance Members cannot also hold department approval access. Choose a separate account.'; end if;
     if exists(select 1 from public.finance_email_preferences f,unnest(f.allowed_types) as c(category)
       where f.user_id=who.id and not exists(select 1 from public.finance_email_preferences f2
        join public.profiles p on p.id=f2.user_id and p.active
        join public.user_roles u on u.user_id=p.id and u.role='finance_reviewer'
        join auth.users au on au.id=p.id and au.email_confirmed_at is not null and lower(au.email)=lower(p.email)
        and (au.banned_until is null or au.banned_until<=now())
        where p.id<>who.id and c.category=any(f2.allowed_types)
          and not exists(select 1 from public.it_administrators i where i.user_id=p.id and i.active)
          and not exists(select 1 from public.user_roles u2 where u2.user_id=p.id and u2.role='super_administrator')))
       then raise exception 'Assign another verified Finance Member to cover this person’s payment categories first.'; end if;
   end if;
 end if;
 if p_action='prepare' then
   insert into private.head_transfers(assignment_id,department,department_key,tier,finance,sender_id,
     sender_email,recipient,recipient_id,token_digest,replaces)
    values(h.id,h.department,h.normalized_department,h.position,t.finance,src.id,lower(src.email),t.recipient,who.id,p_digest,old_id)
    returning * into t;
 elsif p_action='delivered' then
   if t.created_at<=now()-interval '2 minutes' then raise exception 'Delivery timed out. Send a new invitation.'; end if;
   if t.replaces is not null then
     update private.head_transfers set state='Replaced',ended_at=now() where id=t.replaces and state='Pending';
     if not found then raise exception 'The earlier invitation was closed.'; end if;
   end if;
   update private.head_transfers set state='Pending' where id=t.id;
   return '{}'::jsonb;
 end if;
 if p_action in ('prepare','inspect') then
   return jsonb_build_object('id',t.id,'department',t.department,'position',t.tier,'finance',t.finance,
    'sender',t.sender_email,'recipient',t.recipient,'expires',t.expires_at,'needsSetup',who.email_confirmed_at is null,
    'userId',who.id,'includesOther',t.finance and exists(select 1 from public.department_approving_heads
      where user_id=src.id and normalized_department='other'));
 end if;

 if p_action<>'accept' or p_actor is null or who.id is distinct from p_actor or who.email_confirmed_at is null then
   raise exception 'Sign in with the verified account that received the invitation.'; end if;
 -- Hold the assignment and invitation until all pending links and permissions commit.
 for rec in select s.* from public.department_approving_heads s where s.user_id=src.id and
   (s.id=h.id or (t.finance and s.normalized_department='other')) order by s.id for update loop
   update public.department_approving_heads set user_id=dest.id,created_by=src.id where id=rec.id;
   update public.approvers set approver_email=t.recipient,approver_name=coalesce(nullif(dest.full_name,''),dest.email)
     where normalized_department=rec.normalized_department and active
       and (lower(approver_email)=t.sender_email or rec.position=1);
   declare r public.rfp_requests;
   begin
   for r in select * from public.rfp_requests q where q.normalized_department=rec.normalized_department
     and q.final_status in ('Draft Uploading','Pending Department Approval','Returned to Department Approver','Returned to Requestor')
     and coalesce(private.logistics_approval_position(q.department,q.amount),rec.position)=rec.position
     and (lower(q.approver_email)=t.sender_email or rec.position=1 or private.logistics_approval_position(q.department,q.amount) is not null)
     order by q.id for update loop
     update public.rfp_requests set approver_email=t.recipient,approving_head=coalesce(nullif(dest.full_name,''),dest.email),
       -- Preserve the correction version bound to outgoing requestor emails.
       version=case when r.final_status in ('Draft Uploading','Returned to Requestor') then r.version else r.version+1 end where id=r.id;
     update public.approval_tokens set revoked_at=now() where request_id=r.id and used_at is null and revoked_at is null;
     update public.email_notifications set status='cancelled',last_error='Department role transferred'
      where request_id=r.id and template_key='supervisor_review' and status in ('queued','retry','failed');
     if r.final_status='Pending Department Approval' then
       link:=p_links->(r.id::text);
       if link->>'digest' is null or link->>'sealed' is null then raise exception 'The queue changed. Retry acceptance.'; end if;
       insert into public.approval_tokens(request_id,token_hash,reviewer_email,expires_at)
        values (r.id,link->>'digest',t.recipient,now()+make_interval(hours=>p_hours));
       insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
        values (r.id,'supervisor_review',t.recipient,'Review required: '||r.rfp_number,
           jsonb_build_object('reviewTokenCiphertext',link->>'sealed'),r.id::text||':transfer:'||t.id::text);
       refreshed:=array_append(refreshed,r.id);
     elsif r.final_status='Returned to Department Approver' then
       update public.email_notifications set status='cancelled',last_error='Department role transferred'
         where request_id=r.id and template_key='finance_returned' and lower(recipient_email)=t.sender_email and status in ('queued','retry','failed');
       insert into public.email_notifications(request_id,template_key,recipient_email,subject,payload,deduplication_key)
        values (r.id,'finance_returned',t.recipient,r.rfp_number||' returned to Department Head',
          jsonb_build_object('remarks',coalesce(r.finance_remarks,'Review the request in the approval queue.')),r.id::text||':transfer:'||t.id::text);
       refreshed:=array_append(refreshed,r.id);
     end if;
   end loop;
   end;
 end loop;
 if t.finance then
   delete from public.user_roles where user_id=src.id and role='super_administrator';
   delete from public.user_roles where user_id=dest.id and role='finance_reviewer';
   insert into public.user_roles(user_id,role,granted_by) values(dest.id,'super_administrator',src.id);
   update public.profiles set protected_account=false where id=src.id;
   update public.profiles set protected_account=true,department=h.department where id=dest.id;
 else
   insert into public.user_roles(user_id,role,granted_by) values(dest.id,'department_approver',src.id)
     on conflict(user_id,role) do nothing;
   update public.profiles set department=h.department where id=dest.id and
    not exists(select 1 from public.department_approving_heads x where x.user_id=dest.id and x.id<>h.id);
 end if;
 if not exists(select 1 from public.department_approving_heads where user_id=src.id) then
   delete from public.user_roles where user_id=src.id and role='department_approver';
 end if;
 update private.head_transfers set state='Accepted',recipient_id=dest.id,ended_at=now() where id=t.id;
 return jsonb_build_object('refreshed',refreshed);
end $$;
revoke all on function public.handle_head_transfer(text,uuid,uuid,text,text,uuid,jsonb,int) from public,anon,authenticated;
grant execute on function public.handle_head_transfer(text,uuid,uuid,text,text,uuid,jsonb,int) to service_role;

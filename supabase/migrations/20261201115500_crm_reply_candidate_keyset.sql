-- Production worker gets only pointers, not mail contents or unauthenticated data.
-- The worker reads the exact Gmail thread and proves freshness before composing.
create or replace function public.crm_initial_reply_candidates(p_after timestamptz,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(
  jsonb_build_object('id',x.id,'companyId',x.company_id,'contactId',x.contact_id,
  'expectedUpdatedAt',x.company_updated_at,'digest',x.receipt_digest,
  'mailbox',x.mailbox,'providerThreadId',x.provider_thread_id,
  'providerMessageId',x.provider_message_id,'fromEmail',x.from_email,
  'classification',x.classification,'matchStatus',x.match_status,
  'receivedAt',to_char(x.received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
  order by x.received_at desc,x.id desc),'[]'::jsonb)
 from (
  select m.*, c.updated_at as company_updated_at
  from public.crm_inbound_messages m
  join public.crm_companies c on c.id=m.company_id
  join public.crm_contacts t on t.id=m.contact_id and t.company_id=c.id
  where m.mailbox='hello@yjtexlab.com' and m.match_status='matched' and m.classification='reply'
   and not t.suppressed and t.email=m.from_email
   and 'hello@yjtexlab.com'=any(m.to_emails)
   and m.received_at>=greatest(p_after,now()-interval '48 hours')
   and m.created_at>=p_after and p_after is not null
   and ((p_cursor_at is null and p_cursor_id is null) or
    (p_cursor_at is not null and p_cursor_id is not null and (m.received_at,m.id)<(p_cursor_at,p_cursor_id)))
   and not exists (select 1 from public.crm_approval_actions a
     where a.inbound_message_id=m.id)
   and not exists (select 1 from public.crm_inbound_messages n
     where n.mailbox=m.mailbox and n.provider_thread_id=m.provider_thread_id
       and n.id<>m.id and n.received_at>=m.received_at)
  order by m.received_at desc,m.id desc limit 12
 ) x
$$;
revoke all on function public.crm_initial_reply_candidates(timestamptz,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.crm_initial_reply_candidates(timestamptz,timestamptz,uuid) to service_role;

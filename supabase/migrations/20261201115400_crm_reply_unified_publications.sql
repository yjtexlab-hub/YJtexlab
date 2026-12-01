-- One durable publisher for initial and owner-revised drafts; do not start a competing revision publisher.
create or replace function public.crm_pending_initial_reply_publications(p_after timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'kind',q.kind,'state',q.state,'payload',q.payload,
  'payloadDigest',q.payload_digest,'expiresAt',q.expires_at,'messageTs',q.slack_message_ts,
  'providerMessageId',q.provider_message_id)), '[]'::jsonb)
 from (
  select a.*, m.provider_message_id from public.crm_approval_actions a
  join public.crm_inbound_messages m on m.id=a.inbound_message_id
  join public.crm_contacts t on t.id=a.contact_id and t.company_id=a.company_id
  join public.crm_companies c on c.id=a.company_id
  where a.kind='reply' and a.state='draft' and a.slack_message_ts is null and a.expires_at>now()
   and (a.operation_id like 'reply-intake-v1:%' or
     (a.operation_id like 'rev:%' and exists(select 1 from public.crm_audit_events e
       where e.company_id=a.company_id and e.action='reply_draft_revised'
        and e.actor='slack:U0CAK75RSAC' and e.details->>'draft_id'=a.id::text
        and e.details->>'payload_digest'=a.payload_digest)))
   and p_after is not null and a.created_at>=p_after
   and a.expected_updated_at=c.updated_at
   and m.received_at>=p_after and m.mailbox='hello@yjtexlab.com' and m.classification='reply' and m.match_status='matched'
   and m.company_id=a.company_id and m.contact_id=a.contact_id and m.receipt_digest=a.payload->>'inboxDigest'
   and not t.suppressed and t.email=m.from_email and t.email=a.payload->>'to'
   and not exists(select 1 from public.crm_inbound_messages n where n.mailbox=m.mailbox
    and n.provider_thread_id=m.provider_thread_id and n.id<>m.id and n.received_at>=m.received_at)
   order by a.created_at,a.id limit 12
 ) q
$$;
revoke all on function public.crm_pending_initial_reply_publications(timestamptz) from public,anon,authenticated;
grant execute on function public.crm_pending_initial_reply_publications(timestamptz) to service_role;

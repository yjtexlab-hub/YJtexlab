-- Offline candidate. Existing send worker remains unchanged.
create or replace function public.crm_revise_pending_reply(
 p_id uuid,p_digest text,p_message_ts text,p_actor text,p_subject text,p_text_body text
) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a public.crm_approval_actions; n public.crm_approval_actions;
 request_key text; revision_op text; revision_payload jsonb;
begin
 if p_actor is distinct from 'U0CAK75RSAC' or
    p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or
    p_message_ts is null or p_message_ts !~ '^[0-9]{10,}\.[0-9]{6}$' then
  return jsonb_build_object('error','invalid_editor');
 end if;
 if p_subject is null or length(btrim(p_subject)) not between 1 and 998 or p_subject ~ '[[:cntrl:]]'
    or p_text_body is null or length(btrim(p_text_body)) not between 1 and 6000 then
  return jsonb_build_object('error','invalid_reply');
 end if;
 select * into a from public.crm_approval_actions where id=p_id for update;
 if not found then return jsonb_build_object('error','not_found'); end if;
 if a.kind<>'reply' or a.payload_digest<>p_digest or a.slack_message_ts is distinct from p_message_ts
    or a.inbound_message_id is null then return jsonb_build_object('error','card_binding_mismatch'); end if;
 revision_payload=a.payload||jsonb_build_object('subject',btrim(p_subject),'textBody',btrim(p_text_body));
 if revision_payload=a.payload then return jsonb_build_object('error','unchanged_reply'); end if;
 request_key=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(revision_payload::text,'UTF8')),'hex');
 revision_op='rev:'||a.id::text||':'||request_key;
 select * into n from public.crm_approval_actions where operation_id=revision_op;
 if found then
  return jsonb_build_object('id',n.id,'state',n.state,'payloadDigest',n.payload_digest,'reused',true);
 end if;
 if not (a.state='draft' or (a.state='rejected' and a.failure_reason='held_by_owner')) or a.expires_at<=now() then
  return jsonb_build_object('error','draft_not_pending');
 end if;
 if not exists(select 1 from public.crm_companies c where c.id=a.company_id and c.updated_at=a.expected_updated_at)
    or not exists(select 1 from public.crm_contacts t where t.id=a.contact_id and t.company_id=a.company_id
      and not t.suppressed and t.email=a.payload->>'to')
    or not exists(select 1 from public.crm_inbound_messages m where m.id=a.inbound_message_id
      and m.company_id=a.company_id and m.contact_id=a.contact_id and m.classification='reply'
      and m.match_status='matched' and m.mailbox='hello@yjtexlab.com'
      and m.receipt_digest=a.payload->>'inboxDigest') then
  return jsonb_build_object('error','reply_context_changed');
 end if;
 if exists(select 1 from public.crm_approval_actions x where x.inbound_message_id=a.inbound_message_id
      and x.id<>a.id and x.state in ('draft','approved','executing','succeeded','uncertain')) then
  return jsonb_build_object('error','parallel_draft_requires_review');
 end if;
 insert into public.crm_approval_actions(operation_id,request_digest,kind,company_id,contact_id,inbound_message_id,expected_updated_at,payload,payload_digest)
 values(revision_op,request_key,'reply',a.company_id,a.contact_id,a.inbound_message_id,a.expected_updated_at,revision_payload,request_key)
 returning * into n;
 update public.crm_approval_actions set state='rejected',failure_reason='superseded_by_edits' where id=a.id;
 insert into public.crm_audit_events(company_id,actor,action,details)
 values(a.company_id,'slack:'||p_actor,'reply_draft_revised',jsonb_build_object('replaced_id',a.id,'draft_id',n.id,'payload_digest',n.payload_digest));
 return jsonb_build_object('id',n.id,'state',n.state,'payloadDigest',n.payload_digest,'reused',false);
end $$;
revoke all on function public.crm_revise_pending_reply(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.crm_revise_pending_reply(uuid,text,text,text,text,text) to service_role;

create or replace function public.crm_hold_pending_reply(
 p_id uuid,p_digest text,p_message_ts text,p_actor text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.crm_approval_actions;
begin
 if p_actor is distinct from 'U0CAK75RSAC' or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or
    p_message_ts is null or p_message_ts !~ '^[0-9]{10,}\.[0-9]{6}$' then
  return jsonb_build_object('error','invalid_approver');
 end if;
 select * into a from public.crm_approval_actions where id=p_id for update;
 if not found then return jsonb_build_object('error','not_found'); end if;
 if a.kind<>'reply' or a.payload_digest<>p_digest or a.slack_message_ts is distinct from p_message_ts then
  return jsonb_build_object('error','card_binding_mismatch');
 end if;
 if a.state='rejected' and a.failure_reason='held_by_owner' and a.approved_by=p_actor then
  return jsonb_build_object('id',a.id,'state','held','reused',true);
 end if;
 if a.state<>'draft' or a.expires_at<=now() then return jsonb_build_object('error','draft_not_pending'); end if;
 update public.crm_approval_actions set state='rejected',failure_reason='held_by_owner',approved_by=p_actor,approved_at=null where id=a.id;
 insert into public.crm_audit_events(company_id,actor,action,details)
 values(a.company_id,'slack:'||p_actor,'reply_draft_held',jsonb_build_object('approval_id',a.id,'payload_digest',a.payload_digest));
 return jsonb_build_object('id',a.id,'state','held','reused',false);
end $$;
revoke all on function public.crm_hold_pending_reply(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.crm_hold_pending_reply(uuid,text,text,text) to service_role;

create or replace function public.crm_pending_reply_edit_view(p_id uuid,p_digest text,p_message_ts text,p_actor text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare a public.crm_approval_actions;
begin
 if p_actor is distinct from 'U0CAK75RSAC' then return jsonb_build_object('error','invalid_editor'); end if;
 select * into a from public.crm_approval_actions where id=p_id;
 if not found then return jsonb_build_object('error','not_found'); end if;
 if a.kind<>'reply' or a.payload_digest is distinct from p_digest or a.slack_message_ts is null
    or a.slack_message_ts is distinct from p_message_ts then return jsonb_build_object('error','card_binding_mismatch'); end if;
 if not (a.state='draft' or (a.state='rejected' and a.failure_reason='held_by_owner')) or a.expires_at<=now()
    then return jsonb_build_object('error','draft_not_pending'); end if;
 return jsonb_build_object('id',a.id,'to',a.payload->>'to','subject',a.payload->>'subject','textBody',a.payload->>'textBody');
end $$;
revoke all on function public.crm_pending_reply_edit_view(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.crm_pending_reply_edit_view(uuid,text,text,text) to service_role;

create or replace function public.crm_pending_reply_revision_publications()
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'kind',q.kind,'state',q.state,'payload',q.payload,
  'payloadDigest',q.payload_digest,'expiresAt',q.expires_at,'messageTs',q.slack_message_ts)), '[]'::jsonb)
 from (select a.* from public.crm_approval_actions a
   where a.kind='reply' and a.state='draft' and a.slack_message_ts is null and a.expires_at>now()
   and a.operation_id like 'rev:%' and exists(select 1 from public.crm_audit_events e
      where e.company_id=a.company_id and e.action='reply_draft_revised' and e.actor='slack:U0CAK75RSAC'
        and e.details->>'draft_id'=a.id::text and e.details->>'payload_digest'=a.payload_digest)
   order by a.created_at,a.id limit 20) q
$$;
revoke all on function public.crm_pending_reply_revision_publications() from public,anon,authenticated;
grant execute on function public.crm_pending_reply_revision_publications() to service_role;

-- Production worker gets only pointers, not mail contents or unauthenticated data.
-- The worker reads the exact Gmail thread and proves freshness before composing.
create or replace function public.crm_initial_reply_candidates(p_after timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(
  jsonb_build_object('id',x.id,'companyId',x.company_id,'contactId',x.contact_id,
  'expectedUpdatedAt',x.company_updated_at,'digest',x.receipt_digest,
  'mailbox',x.mailbox,'providerThreadId',x.provider_thread_id,
  'providerMessageId',x.provider_message_id,'fromEmail',x.from_email,
  'classification',x.classification,'matchStatus',x.match_status)
  order by x.received_at asc,x.id asc),'[]'::jsonb)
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
   and not exists (select 1 from public.crm_approval_actions a
     where a.inbound_message_id=m.id)
   and not exists (select 1 from public.crm_inbound_messages n
     where n.mailbox=m.mailbox and n.provider_thread_id=m.provider_thread_id
       and n.id<>m.id and n.received_at>=m.received_at)
  order by m.received_at desc,m.id desc limit 12
 ) x
$$;
revoke all on function public.crm_initial_reply_candidates(timestamptz) from public,anon,authenticated;
grant execute on function public.crm_initial_reply_candidates(timestamptz) to service_role;

-- Exact readback recovers local uncertainty after a bind; it has no approval side effects.
create or replace function public.crm_pending_reply_publication_by_id(p_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce((
  select jsonb_build_object('id',a.id,'state',a.state,'messageTs',a.slack_message_ts,'payloadDigest',a.payload_digest)
  from public.crm_approval_actions a
  where a.id=p_id and a.kind='reply'
 ),'{}'::jsonb)
$$;
revoke all on function public.crm_pending_reply_publication_by_id(uuid) from public,anon,authenticated;
grant execute on function public.crm_pending_reply_publication_by_id(uuid) to service_role;

-- Candidate suppression never strands an unbound initial draft after a successful create.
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
   and a.operation_id like 'reply-intake-v1:%' and p_after is not null and a.created_at>=p_after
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

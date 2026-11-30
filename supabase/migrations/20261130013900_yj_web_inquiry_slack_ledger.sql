-- Delivery receipts contain no contact or message text, only row identifiers.
create table public.yj_web_inquiry_slack_receipts (
  key text primary key check (key ~ '^[a-f0-9]{64}$'),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  source_row integer not null check (source_row between 2 and 10000000),
  source text not null check (source in ('website/contact','website/swatches')),
  state text not null default 'queued' check (state in ('queued','sending','sent','uncertain')),
  claim uuid,
  slack_ts text check (slack_ts ~ '^[0-9]{8,14}[.][0-9]{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((state = 'queued' and claim is null) or (state <> 'queued' and claim is not null)),
  check ((state = 'sent') = (slack_ts is not null))
);
alter table public.yj_web_inquiry_slack_receipts enable row level security;
revoke all on public.yj_web_inquiry_slack_receipts from public, anon, authenticated, service_role;
grant select, insert, update on public.yj_web_inquiry_slack_receipts to service_role;
create policy yj_web_inquiry_slack_service on public.yj_web_inquiry_slack_receipts for all to service_role using (true) with check (true);

create function public.yj_web_inquiry_slack_enqueue(p_key text,p_fingerprint text,p_row integer,p_source text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare found_row public.yj_web_inquiry_slack_receipts%rowtype;
begin
  insert into public.yj_web_inquiry_slack_receipts(key,fingerprint,source_row,source)
    values (p_key,p_fingerprint,p_row,p_source) on conflict (key) do nothing;
  select * into found_row from public.yj_web_inquiry_slack_receipts r where r.key = p_key;
  if found_row.fingerprint <> p_fingerprint or found_row.source_row <> p_row or found_row.source <> p_source then
    return pg_catalog.jsonb_build_object('state','conflict');
  end if;
  return pg_catalog.jsonb_build_object('state',found_row.state);
end $$;

create function public.yj_web_inquiry_slack_claim(p_key text,p_fingerprint text,p_claim uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare current_state text;
begin
  if p_claim is null then return pg_catalog.jsonb_build_object('state','conflict'); end if;
  update public.yj_web_inquiry_slack_receipts r set state='sending',claim=p_claim,updated_at=now()
    where r.key=p_key and r.fingerprint=p_fingerprint and r.state='queued' returning r.state into current_state;
  if found then return pg_catalog.jsonb_build_object('state','claimed'); end if;
  select r.state into current_state from public.yj_web_inquiry_slack_receipts r where r.key=p_key and r.fingerprint=p_fingerprint;
  return pg_catalog.jsonb_build_object('state',coalesce(current_state,'missing'));
end $$;

create function public.yj_web_inquiry_slack_finish(p_key text,p_fingerprint text,p_claim uuid,p_slack_ts text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare current_state text;
begin
  update public.yj_web_inquiry_slack_receipts r
    set state=case when p_slack_ts is null then 'uncertain' else 'sent' end,slack_ts=p_slack_ts,updated_at=now()
    where r.key=p_key and r.fingerprint=p_fingerprint and r.claim=p_claim and r.state='sending'
    returning r.state into current_state;
  if found then return pg_catalog.jsonb_build_object('state',current_state); end if;
  -- A lost response after the sent commit cannot be overwritten as uncertain.
  select r.state into current_state from public.yj_web_inquiry_slack_receipts r
    where r.key=p_key and r.fingerprint=p_fingerprint and r.claim=p_claim;
  return pg_catalog.jsonb_build_object('state',coalesce(current_state,'missing'));
end $$;

revoke all on function public.yj_web_inquiry_slack_enqueue(text,text,integer,text) from public,anon,authenticated,service_role;
revoke all on function public.yj_web_inquiry_slack_claim(text,text,uuid) from public,anon,authenticated,service_role;
revoke all on function public.yj_web_inquiry_slack_finish(text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.yj_web_inquiry_slack_enqueue(text,text,integer,text) to service_role;
grant execute on function public.yj_web_inquiry_slack_claim(text,text,uuid) to service_role;
grant execute on function public.yj_web_inquiry_slack_finish(text,text,uuid,text) to service_role;

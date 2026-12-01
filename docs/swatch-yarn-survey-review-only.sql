-- Candidate migration, not applied. Run only on verified company project.
begin;
create schema if not exists swatch_yarn_review;
revoke all on schema swatch_yarn_review from public, anon, authenticated, service_role;
create table swatch_yarn_review.sessions(
  id uuid primary key, group_ids text[] not null, answers jsonb not null default '{}',
  created_at timestamptz not null default now(), receipt uuid unique,
  changed_at timestamptz not null default now(), writes integer not null default 0
);
alter table swatch_yarn_review.sessions enable row level security;
revoke all on table swatch_yarn_review.sessions from public, anon, authenticated, service_role;
create function public.swatch_yarn_survey_operation(p_id uuid,p_op text,p_group text,p_answer text,p_expected text[])
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s swatch_yarn_review.sessions%rowtype;
begin
  if p_op is null or p_op not in ('read','put','final') or p_id is null or
      cardinality(p_expected) not between 1 and 300 or p_expected is null then raise exception 'invalid'; end if;
  if p_op='read' then
    select * into s from swatch_yarn_review.sessions where id=p_id;
    if not found then return jsonb_build_object('status','ok','answers','{}'::jsonb,'receipt',null); end if;
  else
    insert into swatch_yarn_review.sessions(id,group_ids) values(p_id,p_expected) on conflict do nothing;
    select * into strict s from swatch_yarn_review.sessions where id=p_id for update;
  end if;
  if s.group_ids<>p_expected then return jsonb_build_object('status','scope_changed'); end if;
  if p_op='read' then return jsonb_build_object('status','ok','answers',s.answers,'receipt',s.receipt); end if;
  if s.receipt is not null then
    return jsonb_build_object('status',case when p_op='final' then 'ok' else 'finalized' end,'receipt',s.receipt);
  end if;
  if p_op='put' then
    if p_group is null or not (p_group=any(s.group_ids)) or p_answer is null or
       char_length(p_answer) not between 1 and 64 then raise exception 'invalid'; end if;
    if s.answers->>p_group=p_answer then return jsonb_build_object('status','ok'); end if;
    if s.writes>=1000 then return jsonb_build_object('status','rate'); end if;
    update swatch_yarn_review.sessions
      set answers=jsonb_set(answers,array[p_group],to_jsonb(p_answer)),changed_at=now(),writes=writes+1 where id=p_id;
    return jsonb_build_object('status','ok');
  end if;
  if not s.answers ?& s.group_ids then return jsonb_build_object('status','incomplete'); end if;
  update swatch_yarn_review.sessions set receipt=gen_random_uuid(),changed_at=now() where id=p_id returning receipt into s.receipt;
  return jsonb_build_object('status','ok','receipt',s.receipt);
end $$;
revoke all on function public.swatch_yarn_survey_operation(uuid,text,text,text,text[]) from public, anon, authenticated, service_role;
grant execute on function public.swatch_yarn_survey_operation(uuid,text,text,text,text[]) to service_role;
commit;

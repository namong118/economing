-- ================================================================
--  ECONOMING — solar Edge Function 호출 횟수 제한
--
--  왜: solar 함수는 앱에 들어 있는 공개 키만으로 호출할 수 있어,
--      외부에서 Upstage 키를 무료 LLM처럼 쓸 수 있었다.
--      함수가 호출마다 이 RPC로 횟수를 확인하고, 넘으면 LLM을 부르지 않는다.
--
--  실행: Supabase 대시보드 → SQL Editor 에 이 파일 전문을 붙여넣고 한 번 실행.
--        solar 함수를 새 버전으로 배포하기 **전에** 실행한다
--        (RPC가 없으면 새 함수는 모든 요청을 503으로 거절한다).
--
--  저장하는 것: 호출 시각과 호출자 키만.
--    - 로그인 사용자: 'u:' + 사용자 id
--    - 비로그인: 'ip:' + IP의 HMAC 해시 (원문 IP는 저장하지 않음)
--    질문·답변 내용은 저장하지 않는다. 2일 지난 기록은 호출 때마다 지운다.
-- ================================================================

begin;

create table if not exists public.solar_rate_events (
  id         bigint generated always as identity primary key,
  caller_key text        not null,
  created_at timestamptz not null default now()
);

create index if not exists solar_rate_events_key_time_idx
  on public.solar_rate_events (caller_key, created_at);
create index if not exists solar_rate_events_time_idx
  on public.solar_rate_events (created_at);

-- RLS 켜고 정책은 만들지 않는다 → anon·authenticated 는 읽기·쓰기 모두 불가.
-- Edge Function 은 service_role 로 아래 RPC 만 부른다.
alter table public.solar_rate_events enable row level security;

-- 최근 24시간 호출 수가 상한 미만이면 기록하고 allowed = true.
-- 상한에 걸리면 기록하지 않고 allowed = false, reason = 'caller' | 'global'.
create or replace function public.solar_check_rate(
  p_caller_key text,
  p_per_day    integer,
  p_global_per_day integer
)
returns table (allowed boolean, reason text, used integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_since  timestamptz := now() - interval '24 hours';
  v_caller integer;
  v_global integer;
begin
  -- 같은 호출자의 동시 요청이 함께 상한을 넘지 않도록 직렬화
  perform pg_advisory_xact_lock(hashtext('solar_rate:' || p_caller_key));

  delete from solar_rate_events where created_at < now() - interval '2 days';

  select count(*) into v_caller
    from solar_rate_events
   where caller_key = p_caller_key and created_at >= v_since;
  if v_caller >= p_per_day then
    return query select false, 'caller'::text, v_caller;
    return;
  end if;

  select count(*) into v_global
    from solar_rate_events
   where created_at >= v_since;
  if v_global >= p_global_per_day then
    return query select false, 'global'::text, v_caller;
    return;
  end if;

  insert into solar_rate_events (caller_key) values (p_caller_key);
  return query select true, null::text, v_caller + 1;
end;
$$;

revoke all on function public.solar_check_rate(text, integer, integer) from public, anon, authenticated;
grant execute on function public.solar_check_rate(text, integer, integer) to service_role;

commit;

-- 실행 후 확인
-- 1) 테이블과 RLS: rowsecurity 가 true 이면 정상
-- select tablename, rowsecurity from pg_tables where tablename = 'solar_rate_events';
-- 2) anon 이 RPC 를 못 부르는지: false 이면 정상
-- select has_function_privilege('anon', 'public.solar_check_rate(text, integer, integer)', 'execute');

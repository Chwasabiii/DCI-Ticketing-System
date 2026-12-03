begin;

-- Expose only an aggregate online count to authenticated active accounts.
-- Provider identities and team membership remain hidden from requesters.
create or replace function public.get_online_provider_count()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  online_count integer;
begin
  if actor_id is null or not exists (
    select 1 from public.profiles
    where id = actor_id and status = 'active'
  ) then
    raise exception 'An active signed-in account is required.' using errcode = '42501';
  end if;

  select count(*)::integer into online_count
  from public.agent_availability availability
  join public.profiles provider on provider.id = availability.user_id
  where provider.user_side = 'employee'
    and provider.status = 'active'
    and availability.status in ('available', 'busy')
    and availability.last_seen_at >= now() - interval '3 minutes';

  return coalesce(online_count, 0);
end;
$$;

revoke all on function public.get_online_provider_count() from public, anon;
grant execute on function public.get_online_provider_count() to authenticated;

commit;

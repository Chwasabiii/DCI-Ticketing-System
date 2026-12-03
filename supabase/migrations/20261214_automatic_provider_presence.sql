begin;

-- Provider presence follows authentication. Workload may mark a provider Busy
-- internally, while the UI presents both Available and Busy as Online.
create or replace function public.agent_login()
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  next_status text;
  open_workload integer;
  max_workload integer;
begin
  if actor_id is null or public.current_side() <> 'employee' then
    raise exception 'Only signed-in service providers can update provider availability.';
  end if;

  select count(*)::integer into open_workload from public.tickets
    where assigned_to = actor_id and status::text not in ('resolved','closed','rejected');
  select config.max_open_tickets into max_workload
    from public.ticket_automation_config config where config.id;

  next_status := case when open_workload >= coalesce(max_workload, 10) then 'busy' else 'available' end;
  insert into public.agent_availability(user_id,status,last_seen_at,updated_at)
    values(actor_id,next_status,now(),now())
    on conflict(user_id) do update
      set status=excluded.status,last_seen_at=now(),updated_at=now();

  if next_status = 'available' then
    perform public.claim_inbox_tickets_for_current_agent();
  end if;
  return next_status;
end $$;

create or replace function public.agent_logout()
returns text language plpgsql security definer set search_path = '' as $$
declare actor_id uuid := auth.uid();
begin
  if actor_id is null or public.current_side() <> 'employee' then
    return 'offline';
  end if;
  insert into public.agent_availability(user_id,status,last_seen_at,updated_at)
    values(actor_id,'offline',now(),now())
    on conflict(user_id) do update
      set status='offline',last_seen_at=now(),updated_at=now();
  return 'offline';
end $$;

-- This RPC is now a heartbeat only; providers cannot choose their own status.
create or replace function public.set_agent_availability(p_status text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  next_status text;
  cap integer;
  workload integer;
begin
  if auth.uid() is null or public.current_side() <> 'employee' then
    raise exception 'Only signed-in service providers can send an availability heartbeat.';
  end if;
  if p_status is not null then
    raise exception 'Provider status is managed automatically at sign-in and sign-out.' using errcode='42501';
  end if;

  select max_open_tickets into cap from public.ticket_automation_config where id;
  select count(*)::integer into workload from public.tickets
    where assigned_to=auth.uid() and status::text not in ('resolved','closed','rejected');
  next_status := case when workload >= coalesce(cap,10) then 'busy' else 'available' end;
  insert into public.agent_availability(user_id,status,last_seen_at,updated_at)
    values(auth.uid(),next_status,now(),now())
    on conflict(user_id) do update
      set status=excluded.status,last_seen_at=now(),updated_at=now();
  return next_status;
end $$;

revoke all on function public.agent_login() from public, anon;
grant execute on function public.agent_login() to authenticated;
revoke all on function public.agent_logout() from public, anon;
grant execute on function public.agent_logout() to authenticated;
revoke all on function public.set_agent_availability(text) from public, anon;
grant execute on function public.set_agent_availability(text) to authenticated;

commit;

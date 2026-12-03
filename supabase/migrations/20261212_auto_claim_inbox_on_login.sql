begin;

-- Let an online provider claim the oldest/highest-priority tickets waiting in
-- their own team's inbox, without exceeding the configured workload cap.
create or replace function public.claim_inbox_tickets_for_current_agent()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  actor_team_id bigint;
  max_workload integer;
  open_workload integer;
  claimed_count integer := 0;
  item record;
begin
  if actor_id is null or public.current_side() <> 'employee' then
    raise exception 'Only signed-in service providers can claim inbox tickets.';
  end if;

  select service_team_id into actor_team_id
    from public.profiles where id = actor_id and status = 'active';
  if actor_team_id is null then
    raise exception 'Your active service team could not be found.';
  end if;

  if not exists (
    select 1 from public.agent_availability
    where user_id = actor_id and status = 'available'
      and last_seen_at >= now() - interval '3 minutes'
  ) then
    return 0;
  end if;

  select max_open_tickets into max_workload
    from public.ticket_automation_config where id;
  max_workload := coalesce(max_workload, 10);

  select count(*)::integer into open_workload
    from public.tickets
    where assigned_to = actor_id and status::text not in ('resolved','closed','rejected');

  for item in
    select ticket.id
    from public.tickets ticket
    where ticket.service_team_id = actor_team_id
      and ticket.assigned_to is null
      and ticket.status::text in ('open','under_review')
      and (ticket.ccg_request_type is null or exists (
        select 1 from public.user_roles user_role
        join public.roles role on role.id = user_role.role_id
        where user_role.user_id = actor_id
          and role.name in ('Personnel','Coordinator')
      ))
    order by ticket.overdue_flag desc,
      case ticket.priority::text when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end,
      ticket.created_at, ticket.id
    for update of ticket skip locked
  loop
    exit when open_workload >= max_workload;
    if public.claim_team_ticket(item.id) then
      claimed_count := claimed_count + 1;
      open_workload := open_workload + 1;
    end if;
  end loop;

  return claimed_count;
end $$;

revoke all on function public.claim_inbox_tickets_for_current_agent() from public, anon;
grant execute on function public.claim_inbox_tickets_for_current_agent() to authenticated;

create or replace function public.agent_login()
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  existing_status text;
  next_status text;
  open_workload integer;
  max_workload integer;
begin
  if actor_id is null or public.current_side() <> 'employee' then
    raise exception 'Only signed-in service providers can update provider availability.';
  end if;

  select availability.status into existing_status
    from public.agent_availability availability where availability.user_id = actor_id;
  select count(*)::integer into open_workload from public.tickets
    where assigned_to = actor_id and status::text not in ('resolved','closed','rejected');
  select config.max_open_tickets into max_workload
    from public.ticket_automation_config config where config.id;

  next_status := case
    when existing_status = 'on_leave' then 'on_leave'
    when open_workload >= coalesce(max_workload, 10) then 'busy'
    else 'available'
  end;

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
declare
  actor_id uuid := auth.uid();
  next_status text;
begin
  if actor_id is null or public.current_side() <> 'employee' then
    return 'offline';
  end if;
  insert into public.agent_availability as current_availability(user_id,status,last_seen_at,updated_at)
    values(actor_id,'offline',now(),now())
    on conflict(user_id) do update
      set status=case when current_availability.status='on_leave' then 'on_leave' else 'offline' end,
          last_seen_at=now(),updated_at=now()
    returning status into next_status;
  return next_status;
end $$;

revoke all on function public.agent_login() from public, anon;
grant execute on function public.agent_login() to authenticated;
revoke all on function public.agent_logout() from public, anon;
grant execute on function public.agent_logout() to authenticated;

commit;

begin;

-- Give tickets that have received no first response to the least-loaded
-- available provider after one Manila office business day (8 hours).
create or replace function public.assign_waiting_tickets()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  assigned_count integer := 0;
  item record;
  next_agent uuid;
  max_workload integer;
begin
  perform pg_catalog.set_config('pmsg.automatic_ticket_reassignment','on',true);
  select max_open_tickets into max_workload
    from public.ticket_automation_config where id;

  for item in
    select ticket.id, ticket.service_team_id
    from public.tickets ticket
    where ticket.assigned_to is null
      and ticket.first_response_at is null
      and ticket.resolved_at is null
      and ticket.status::text in ('open','under_review')
      and ticket.service_team_id is not null
      and now() >= public.add_sla_business_days(coalesce(ticket.reopened_at, ticket.created_at), 1)
    order by ticket.created_at, ticket.id
    for update of ticket skip locked
  loop
    update public.tickets set overdue_flag = true where id = item.id;
    select availability.user_id into next_agent
    from public.agent_availability availability
    join public.profiles profile
      on profile.id = availability.user_id
      and profile.status = 'active'
      and profile.user_side = 'employee'
      and profile.service_team_id = item.service_team_id
    join public.user_roles user_role on user_role.user_id = profile.id
    join public.roles role on role.id = user_role.role_id
    where availability.status = 'available'
      and availability.last_seen_at >= now() - interval '3 minutes'
      and role.name in ('Coordinator','Personnel','Manager')
      and (
        select count(*) from public.tickets open_ticket
        where open_ticket.assigned_to = profile.id
          and open_ticket.status::text not in ('resolved','closed','rejected')
      ) < coalesce(max_workload, 10)
    group by availability.user_id, availability.last_seen_at
    order by (
      select count(*) from public.tickets open_ticket
      where open_ticket.assigned_to = availability.user_id
        and open_ticket.status::text not in ('resolved','closed','rejected')
    ), availability.last_seen_at desc
    limit 1;

    if next_agent is not null then
      update public.tickets
        set assigned_to = next_agent, status = 'assigned', overdue_flag = false
        where id = item.id and assigned_to is null;
      if found then
        insert into public.ticket_reassignments(ticket_id,from_agent_id,to_agent_id,reason)
          values(item.id,null,next_agent,'Automatically assigned after one business day without a first response.');
        assigned_count := assigned_count + 1;
      end if;
    end if;
    next_agent := null;
  end loop;

  perform pg_catalog.set_config('pmsg.automatic_ticket_reassignment','off',true);
  return assigned_count;
end $$;

revoke all on function public.assign_waiting_tickets() from public, anon, authenticated;
grant execute on function public.assign_waiting_tickets() to postgres;

do $$ begin
  if exists (select 1 from pg_catalog.pg_extension where extname='pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname='assign-waiting-tickets-every-5-minutes';
    perform cron.schedule(
      'assign-waiting-tickets-every-5-minutes',
      '*/5 * * * *',
      'select public.assign_waiting_tickets();'
    );
  end if;
end $$;

commit;

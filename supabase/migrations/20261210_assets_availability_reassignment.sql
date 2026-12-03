begin;

create table public.assets (
  id bigint generated always as identity primary key,
  property_number text not null unique check (char_length(btrim(property_number)) between 1 and 80),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  description text,
  date_purchased date,
  assigned_to uuid references public.profiles(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'maintenance', 'retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assets_assigned_to_idx on public.assets(assigned_to);
grant usage, select on sequence public.assets_id_seq to service_role;
alter table public.assets enable row level security;
grant select on public.assets to authenticated;
grant select, insert, update, delete on public.assets to service_role;
create policy "assets read visible to owner and staff" on public.assets for select to authenticated
  using (assigned_to = auth.uid() or public.current_side() in ('employee', 'admin'));
grant insert, update, delete on public.assets to authenticated;
create policy "assets admin manage" on public.assets for all to authenticated
  using (public.current_side() = 'admin') with check (public.current_side() = 'admin');

alter table public.tickets
  add column asset_id bigint references public.assets(id) on delete set null,
  add column repeat_count integer not null default 0 check (repeat_count >= 0),
  add column recurring_problem boolean not null default false,
  add column overdue_flag boolean not null default false;
create index tickets_asset_id_idx on public.tickets(asset_id) where asset_id is not null;

create or replace function public.guard_ticket_asset_assignment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.asset_id is not null and not exists (
    select 1 from public.assets asset where asset.id=new.asset_id
      and (public.current_side() in ('employee','admin') or asset.assigned_to=new.requester_id)
  ) then raise exception 'The selected asset is not assigned to this requester.'; end if;
  return new;
end $$;
create trigger tickets_guard_asset_assignment before insert or update of asset_id on public.tickets
  for each row execute function public.guard_ticket_asset_assignment();

create or replace function public.require_ticket_resolution_note()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status::text='resolved' and old.status::text is distinct from 'resolved'
    and char_length(btrim(coalesce(new.resolution_notes,''))) not between 10 and 5000 then
    raise exception 'Document the root cause and fix in the resolution note before resolving this ticket.';
  end if;
  return new;
end $$;
create trigger tickets_require_resolution_note before update of status,resolution_notes on public.tickets
  for each row execute function public.require_ticket_resolution_note();

create table public.agent_availability (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  status text not null default 'offline' check (status in ('available', 'busy', 'offline', 'on_leave')),
  last_seen_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.agent_availability enable row level security;
grant select on public.agent_availability to authenticated;
grant select, insert, update, delete on public.agent_availability to service_role;
create policy "availability visible to staff" on public.agent_availability for select to authenticated
  using (public.current_side() in ('employee', 'admin'));
insert into public.agent_availability(user_id,status)
  select id,'offline' from public.profiles where user_side='employee'
  on conflict(user_id) do nothing;

create table public.ticket_automation_config (
  id boolean primary key default true check (id),
  max_open_tickets integer not null default 10 check (max_open_tickets between 1 and 1000),
  repeat_threshold integer not null default 3 check (repeat_threshold between 2 and 100),
  updated_at timestamptz not null default now()
);
insert into public.ticket_automation_config(id) values (true) on conflict (id) do nothing;
alter table public.ticket_automation_config enable row level security;
grant select on public.ticket_automation_config to authenticated;
grant select, insert, update, delete on public.ticket_automation_config to service_role;
create policy "automation config readable by staff" on public.ticket_automation_config for select to authenticated
  using (public.current_side() in ('employee', 'admin'));

create or replace function public.sync_agent_workload_after_config_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_availability availability set status=case
    when availability.status in ('offline','on_leave') then availability.status
    when workload.open_count >= new.max_open_tickets then 'busy'
    else 'available' end,updated_at=now()
  from (select profile.id,count(ticket.id)::integer as open_count from public.profiles profile
    left join public.tickets ticket on ticket.assigned_to=profile.id and ticket.status::text not in ('resolved','closed','rejected')
    where profile.user_side='employee' group by profile.id) workload
  where availability.user_id=workload.id;
  return new;
end $$;
create trigger ticket_automation_config_sync_availability after update of max_open_tickets on public.ticket_automation_config
  for each row execute function public.sync_agent_workload_after_config_change();

create table public.ticket_reassignments (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references public.tickets(id) on delete cascade,
  from_agent_id uuid references public.profiles(id) on delete set null,
  to_agent_id uuid references public.profiles(id) on delete set null,
  reason text not null,
  created_at timestamptz not null default now()
);
create index ticket_reassignments_ticket_created_idx on public.ticket_reassignments(ticket_id,created_at desc);
create index tickets_recurring_problem_idx on public.tickets(id) where recurring_problem;
alter table public.ticket_reassignments enable row level security;
grant select on public.ticket_reassignments to authenticated;
grant select, insert, update, delete on public.ticket_reassignments to service_role;
create policy "reassignment history visible with ticket" on public.ticket_reassignments for select to authenticated
  using (public.can_view_ticket(ticket_id));

create or replace function public.set_agent_availability(p_status text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  next_status text;
  cap integer;
  workload integer;
  existing_status text;
begin
  if public.current_side() <> 'employee' then raise exception 'Only employees can update availability.'; end if;
  select max_open_tickets into cap from public.ticket_automation_config where id;
  select count(*) into workload from public.tickets
    where assigned_to = auth.uid() and status::text not in ('resolved','closed','rejected');
  select status into existing_status from public.agent_availability where user_id=auth.uid();
  if p_status not in ('available','busy','offline','on_leave') and p_status is not null then
    raise exception 'Invalid availability status.';
  end if;
  next_status := case
    when p_status is null and existing_status in ('offline','on_leave') then existing_status
    when p_status in ('offline','on_leave') then p_status
    when workload >= coalesce(cap,10) then 'busy'
    when p_status is null and existing_status is not null then existing_status
    when p_status is null then 'available'
    else p_status
  end;
  insert into public.agent_availability(user_id,status,last_seen_at,updated_at)
    values(auth.uid(),next_status,now(),now())
    on conflict(user_id) do update set status=excluded.status,last_seen_at=now(),updated_at=now();
  return next_status;
end $$;
revoke all on function public.set_agent_availability(text) from public, anon;
grant execute on function public.set_agent_availability(text) to authenticated;

create or replace function public.sync_agent_workload_availability()
returns trigger language plpgsql security definer set search_path = '' as $$
declare target_id uuid; cap integer; workload integer; current_status text; previous_id uuid;
begin
  target_id := coalesce(new.assigned_to, old.assigned_to);
  previous_id := old.assigned_to;
  if target_id is null then return new; end if;
  select max_open_tickets into cap from public.ticket_automation_config where id;
  select count(*) into workload from public.tickets
    where assigned_to=target_id and status::text not in ('resolved','closed','rejected');
  select status into current_status from public.agent_availability where user_id=target_id;
  if current_status in ('offline','on_leave') then return new; end if;
  insert into public.agent_availability(user_id,status,last_seen_at)
    values(target_id,case when workload >= coalesce(cap,10) then 'busy' else 'available' end,now())
    on conflict(user_id) do update set status=excluded.status,updated_at=now();
  if previous_id is not null and previous_id is distinct from target_id then
    select count(*) into workload from public.tickets
      where assigned_to=previous_id and status::text not in ('resolved','closed','rejected');
    select status into current_status from public.agent_availability where user_id=previous_id;
    if current_status not in ('offline','on_leave') then
      update public.agent_availability set status=case when workload >= coalesce(cap,10) then 'busy' else 'available' end,updated_at=now()
      where user_id=previous_id;
    end if;
  end if;
  return new;
end $$;
create trigger tickets_sync_agent_availability after insert or update of assigned_to,status on public.tickets
  for each row execute function public.sync_agent_workload_availability();

create or replace function public.link_repeated_ticket()
returns trigger language plpgsql security definer set search_path = '' as $$
declare previous_ticket public.tickets%rowtype;
begin
  select old_ticket.* into previous_ticket from public.tickets old_ticket
  where old_ticket.requester_id=new.requester_id
    and old_ticket.id<>new.id
    and old_ticket.status::text in ('resolved','closed')
    and (
      (new.service_category is not null and old_ticket.service_category=new.service_category)
      or (new.ccg_request_type is not null and old_ticket.ccg_request_type=new.ccg_request_type)
      or (new.asset_id is not null and old_ticket.asset_id=new.asset_id)
    )
  order by old_ticket.resolved_at desc nulls last, old_ticket.created_at desc limit 1;
  if previous_ticket.id is null then return new; end if;
  insert into public.ticket_links(ticket_id,related_ticket_id,created_by)
    values(least(new.id,previous_ticket.id),greatest(new.id,previous_ticket.id),new.requester_id)
    on conflict do nothing;
  return new;
end $$;
create trigger tickets_link_repeated_ticket after insert on public.tickets
  for each row execute function public.link_repeated_ticket();

create or replace function public.prepare_repeated_ticket()
returns trigger language plpgsql security definer set search_path = '' as $$
declare prior_count integer; threshold integer;
begin
  select count(*) into prior_count from public.tickets prior
    where prior.requester_id=new.requester_id
      and prior.status::text in ('resolved','closed')
      and ((new.service_category is not null and prior.service_category=new.service_category)
        or (new.ccg_request_type is not null and prior.ccg_request_type=new.ccg_request_type)
        or (new.asset_id is not null and prior.asset_id=new.asset_id));
  select repeat_threshold into threshold from public.ticket_automation_config where id;
  new.repeat_count := prior_count;
  new.recurring_problem := prior_count >= coalesce(threshold,3);
  return new;
end $$;
create trigger tickets_prepare_repeat_before_insert before insert on public.tickets
  for each row execute function public.prepare_repeated_ticket();

-- Keep the current role checks intact, with one uncallable-by-users allowance for the revoked cron transaction.
create or replace function public.guard_ticket_update_permissions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor_side public.user_side := public.current_side(); actor_team_id bigint;
  can_route boolean; can_work boolean; can_status boolean;
  only_client_close_fields boolean; only_client_reopen_fields boolean; only_employee_claim_fields boolean;
  only_priority_review_fields boolean; only_software_csr_escalation_fields boolean;
  only_route_fields boolean; only_work_fields boolean;
begin
  if current_setting('pmsg.automatic_ticket_reassignment',true)='on' and auth.uid() is null then return new; end if;
  if current_setting('pmsg.recording_first_response',true)='on'
     and (to_jsonb(new)-array['first_response_at','updated_at'])=(to_jsonb(old)-array['first_response_at','updated_at'])
     and new.first_response_at is not null then return new; end if;
  if actor_side='admin' then return new; end if;
  if actor_side is null then raise exception 'An active account is required to update tickets.'; end if;
  select service_team_id into actor_team_id from public.profiles where id=auth.uid();
  select exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where ur.user_id=auth.uid() and r.name='Coordinator') or public.is_it_support_provider() into can_route;
  select exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where ur.user_id=auth.uid() and r.name='Personnel') or public.is_it_support_provider() into can_work;
  select exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where ur.user_id=auth.uid() and r.name='Coordinator') or public.is_it_support_provider() into can_status;
  only_client_close_fields := (to_jsonb(new)-array['status','closed_at','updated_at'])=(to_jsonb(old)-array['status','closed_at','updated_at']);
  if actor_side='client' and old.requester_id=auth.uid() and old.status='resolved' and new.status='closed' and only_client_close_fields then return new; end if;
  only_client_reopen_fields := (to_jsonb(new)-array['status','resolved_at','closed_at','due_date','first_response_at','reopened_at','updated_at','ccg_database_result','ccg_followup_type','ccg_followup_status','ccg_stage_due_at','ccg_vendor_expected_at','ccg_vendor_due_at','ccg_vendor_wait_started_at','ccg_vendor_wait_seconds','ccg_requester_wait_started_at','ccg_requester_wait_seconds'])=(to_jsonb(old)-array['status','resolved_at','closed_at','due_date','first_response_at','reopened_at','updated_at','ccg_database_result','ccg_followup_type','ccg_followup_status','ccg_stage_due_at','ccg_vendor_expected_at','ccg_vendor_due_at','ccg_vendor_wait_started_at','ccg_vendor_wait_seconds','ccg_requester_wait_started_at','ccg_requester_wait_seconds']);
  if actor_side='client' and old.requester_id=auth.uid() and old.status in ('resolved','closed') and new.status='open' and new.reopened_at is not null and only_client_reopen_fields then return new; end if;
  only_employee_claim_fields := (to_jsonb(new)-array['assigned_to','status','updated_at'])=(to_jsonb(old)-array['assigned_to','status','updated_at']);
  if actor_side='employee' and actor_team_id=old.service_team_id and new.assigned_to=auth.uid() and old.assigned_to is distinct from auth.uid() and old.status not in ('resolved','closed','rejected')
    and ((old.status in ('open','under_review') and new.status='assigned') or (old.ccg_request_type is not null and old.status='under_review' and new.status='under_review') or (old.status not in ('open','under_review') and new.status=old.status))
    and only_employee_claim_fields and (old.assigned_to is null or public.ticket_sla_is_at_risk(old.id)) then return new; end if;
  only_priority_review_fields := (to_jsonb(new)-array['impact','urgency','priority','priority_reviewed_at','priority_reviewed_by','updated_at'])=(to_jsonb(old)-array['impact','urgency','priority','priority_reviewed_at','priority_reviewed_by','updated_at']);
  if actor_side='employee' and actor_team_id=old.service_team_id and can_work and old.status not in ('resolved','closed','rejected') and new.priority_reviewed_at is not null and new.priority_reviewed_by=auth.uid() and only_priority_review_fields then return new; end if;
  only_software_csr_escalation_fields := (to_jsonb(new)-array['service_team_id','assigned_to','status','updated_at'])=(to_jsonb(old)-array['service_team_id','assigned_to','status','updated_at']);
  if current_setting('pmsg.escalating_software_csr_ticket',true)=old.id::text and actor_side='employee' and actor_team_id=old.service_team_id and can_work and old.request_type='incident_report' and old.service_category='software' and old.status='in_progress' and nullif(btrim(old.resolution_notes),'') is not null and new.service_team_id=(select id from public.service_teams where slug='software-csr' and is_active) and new.assigned_to is null and new.status='open' and only_software_csr_escalation_fields then return new; end if;
  only_route_fields := (to_jsonb(new)-array['priority','impact','urgency','assigned_to','due_date','status','resolved_at','priority_reviewed_at','priority_reviewed_by','updated_at'])=(to_jsonb(old)-array['priority','impact','urgency','assigned_to','due_date','status','resolved_at','priority_reviewed_at','priority_reviewed_by','updated_at']);
  if actor_side='employee' and actor_team_id=old.service_team_id and can_route and only_route_fields and new.status not in ('resolved','closed','rejected') then return new; end if;
  only_work_fields := (to_jsonb(new)-array['status','resolution_notes','resolved_at','updated_at','ccg_database_result','ccg_followup_type','ccg_followup_status','ccg_stage_due_at','ccg_vendor_expected_at','ccg_vendor_due_at','ccg_vendor_wait_started_at','ccg_vendor_wait_seconds','ccg_requester_wait_started_at','ccg_requester_wait_seconds'])=(to_jsonb(old)-array['status','resolution_notes','resolved_at','updated_at','ccg_database_result','ccg_followup_type','ccg_followup_status','ccg_stage_due_at','ccg_vendor_expected_at','ccg_vendor_due_at','ccg_vendor_wait_started_at','ccg_vendor_wait_seconds','ccg_requester_wait_started_at','ccg_requester_wait_seconds']);
  if actor_side='employee' and actor_team_id=old.service_team_id and (can_work or can_status) and only_work_fields then return new; end if;
  raise exception 'You do not have permission to change these ticket fields.' using errcode='42501';
end $$;

create or replace function public.reassign_overdue_tickets()
returns integer language plpgsql security definer set search_path = '' as $$
declare moved integer := 0; item record; next_agent uuid;
begin
  perform pg_catalog.set_config('pmsg.automatic_ticket_reassignment','on',true);
  update public.agent_availability set status='offline',updated_at=now()
    where status in ('available','busy') and last_seen_at < now()-interval '3 minutes';
  for item in
    select t.id,t.assigned_to,t.service_team_id,t.priority,t.created_at,t.reopened_at,t.first_response_at,t.resolved_at,t.status
    from public.tickets t
    left join public.ticket_sla_policies p on p.priority_group=case when t.priority::text in ('high','urgent') then 'high' else 'standard' end
    where t.status::text not in ('resolved','closed','rejected')
      and t.resolved_at is null
      and not exists (select 1 from public.ticket_reassignments history where history.ticket_id=t.id)
      and (
        (t.ccg_request_type is null and p.priority_group is not null
          and now() >= public.add_sla_business_days(coalesce(t.reopened_at,t.created_at),p.resolution_business_days))
        or (t.ccg_request_type is not null and t.status::text<>'waiting_for_info'
          and t.ccg_stage_due_at is not null and now()>=t.ccg_stage_due_at)
      )
    for update of t skip locked
  loop
    update public.tickets set overdue_flag=true where id=item.id;
    select a.user_id into next_agent from public.agent_availability a
    join public.profiles profile on profile.id=a.user_id and profile.status='active' and profile.user_side='employee'
    left join lateral (select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where ur.user_id=a.user_id and r.name in ('Coordinator','Personnel','Manager') limit 1) role_check on true
    where a.status='available' and a.user_id is distinct from item.assigned_to
      and (profile.service_team_id=item.service_team_id or item.service_team_id is null)
      and role_check is not null
    order by (select count(*) from public.tickets open_ticket where open_ticket.assigned_to=a.user_id and open_ticket.status::text not in ('resolved','closed','rejected')),a.last_seen_at desc nulls last
    limit 1;
    if next_agent is not null then
      update public.tickets set assigned_to=next_agent,overdue_flag=false where id=item.id;
      insert into public.ticket_reassignments(ticket_id,from_agent_id,to_agent_id,reason)
        values(item.id,item.assigned_to,next_agent,'Automatically reassigned after resolution SLA was missed.');
      insert into public.notifications(user_id,ticket_id,type,message,dedupe_key)
        values(next_agent,item.id,'ticket_overdue_reassigned','An overdue ticket was reassigned to you.','overdue-reassigned:'||item.id::text||':'||next_agent::text||':'||now()::date::text);
      moved:=moved+1;
    end if;
  end loop;
  perform pg_catalog.set_config('pmsg.automatic_ticket_reassignment','off',true);
  return moved;
end $$;
revoke all on function public.reassign_overdue_tickets() from public, anon, authenticated;
grant execute on function public.reassign_overdue_tickets() to postgres;

do $$ begin
  if exists (select 1 from pg_catalog.pg_extension where extname='pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname='reassign-overdue-tickets-every-5-minutes';
    perform cron.schedule('reassign-overdue-tickets-every-5-minutes','*/5 * * * *','select public.reassign_overdue_tickets();');
  end if;
end $$;

commit;

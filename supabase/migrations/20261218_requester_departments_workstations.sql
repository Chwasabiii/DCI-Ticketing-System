begin;

create table public.requester_departments (
  id bigint generated always as identity primary key,
  name text not null unique check (char_length(btrim(name)) between 1 and 120),
  code text unique check (code is null or char_length(btrim(code)) between 1 and 30),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.requester_departments (name, code) values
  ('Accounting', 'ACCT'),
  ('Human Resources', 'HR')
on conflict (name) do update set is_active = true, updated_at = now();

alter table public.requester_departments enable row level security;
grant select, insert, update, delete on public.requester_departments to authenticated;
grant select, insert, update, delete on public.requester_departments to service_role;
grant usage, select on sequence public.requester_departments_id_seq to authenticated, service_role;

alter table public.profiles
  add column requester_department_id bigint
    references public.requester_departments(id) on delete restrict;
create index profiles_requester_department_id_idx
  on public.profiles(requester_department_id)
  where requester_department_id is not null;

alter table public.assets
  add column asset_type text not null default 'other'
    check (asset_type in ('pc', 'laptop', 'printer', 'monitor', 'peripheral', 'other')),
  add column brand text,
  add column model text,
  add column cubicle_or_location text,
  add column department_id bigint
    references public.requester_departments(id) on delete set null;
create index assets_department_id_idx on public.assets(department_id)
  where department_id is not null;

alter table public.tickets
  add column requester_department_id bigint
    references public.requester_departments(id) on delete restrict,
  add column location_snapshot text
    check (location_snapshot is null or char_length(location_snapshot) <= 160);
create index tickets_requester_department_created_idx
  on public.tickets(requester_department_id, created_at desc)
  where requester_department_id is not null;

create policy "requester departments visible to active users"
  on public.requester_departments for select to authenticated
  using (
    public.current_side() is not null
    and (
      public.current_side() in ('employee', 'admin')
      or is_active
      or exists (
        select 1 from public.profiles profile
        where profile.id = auth.uid()
          and profile.requester_department_id = requester_departments.id
      )
    )
  );
create policy "admins manage requester departments"
  on public.requester_departments for all to authenticated
  using (public.current_side() = 'admin')
  with check (public.current_side() = 'admin');

create or replace function public.guard_requester_department_profile_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.requester_department_id is distinct from old.requester_department_id
    and auth.uid() is not null
    and public.current_side() is distinct from 'admin' then
    raise exception 'Only administrators can change a requester department.';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_requester_department_update
  before update of requester_department_id on public.profiles
  for each row execute function public.guard_requester_department_profile_update();

create or replace function public.guard_ticket_asset_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.asset_id is not null and not exists (
    select 1 from public.assets asset
    where asset.id = new.asset_id
      and (
        public.current_side() in ('employee', 'admin')
        or (
          asset.status = 'active'
          and (asset.assigned_to is null or asset.assigned_to = new.requester_id)
        )
      )
  ) then
    raise exception 'The selected asset is not assigned to this requester or available as shared equipment.';
  end if;
  if new.asset_id is not null and not exists (
    select 1 from public.service_teams team
    where team.id = new.service_team_id and team.slug = 'it-support'
  ) then
    raise exception 'Assets can only be attached to IT Support tickets.';
  end if;
  return new;
end;
$$;

drop policy if exists "assets read visible to owner and staff" on public.assets;
create policy "assets read visible to owner and staff"
  on public.assets for select to authenticated
  using (
    assigned_to = auth.uid()
    or assigned_to is null
    or public.current_side() in ('employee', 'admin')
  );

drop policy if exists "assets admin manage" on public.assets;
create policy "assets staff manage"
  on public.assets for all to authenticated
  using (public.current_side() in ('employee', 'admin'))
  with check (public.current_side() in ('employee', 'admin'));

create or replace function public.snapshot_ticket_requester_details()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  department_id bigint;
  asset_location text;
begin
  if exists (
    select 1 from public.service_teams team
    where team.id = new.service_team_id and team.slug <> 'it-support'
  ) and (new.asset_id is not null or nullif(btrim(new.location_snapshot), '') is not null) then
    raise exception 'Asset and location details are only available for IT Support tickets.';
  end if;

  if tg_op = 'UPDATE' then
    if new.requester_department_id is distinct from old.requester_department_id
      or new.location_snapshot is distinct from old.location_snapshot then
      raise exception 'Requester department and location snapshots cannot be changed after ticket creation.';
    end if;
    return new;
  end if;

  select profile.requester_department_id
    into department_id
  from public.profiles profile
  where profile.id = new.requester_id;

  if department_id is null and public.current_side() = 'client' then
    raise exception 'Your requester department is not set. Contact an administrator before submitting a ticket.';
  end if;
  if public.current_side() = 'client' and not exists (
    select 1 from public.requester_departments department
    where department.id = department_id and department.is_active
  ) then
    raise exception 'Your requester department is inactive. Contact an administrator before submitting a ticket.';
  end if;
  new.requester_department_id := department_id;

  if new.asset_id is not null then
    select asset.cubicle_or_location
      into asset_location
    from public.assets asset
    where asset.id = new.asset_id;
  end if;

  if nullif(btrim(new.location_snapshot), '') is null then
    new.location_snapshot := asset_location;
  end if;
  return new;
end;
$$;

create trigger tickets_snapshot_requester_details
  before insert or update on public.tickets
  for each row execute function public.snapshot_ticket_requester_details();

create or replace function public.find_similar_resolved_tickets(
  p_title text,
  p_service_category text default null,
  p_asset_id bigint default null,
  p_ccg_request_type text default null,
  p_team_slug text default null
)
returns table (id bigint, ticket_no text, title text, resolved_at timestamptz, resolution_notes text)
language plpgsql stable security definer set search_path = '' as $$
declare requester uuid := auth.uid(); window_days integer; terms tsquery;
begin
  if requester is null or public.current_side() is distinct from 'client' then
    raise exception 'Only requesters can look up their resolved tickets.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) < 8 or char_length(p_title) > 200 then return; end if;
  select repeat_match_window_days into window_days from public.ticket_automation_config where id;
  terms := plainto_tsquery('simple', left(btrim(p_title), 200));
  if numnode(terms) = 0 then return; end if;

  if p_asset_id is not null and exists (
    select 1 from public.tickets prior
    join public.service_teams team on team.id = prior.service_team_id
    where prior.requester_id = requester and prior.asset_id = p_asset_id
      and prior.status::text in ('resolved', 'closed')
      and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
      and (p_team_slug is null or team.slug = p_team_slug)
  ) then
    return query
      select prior.id, prior.ticket_no, prior.title, coalesce(prior.resolved_at, prior.closed_at), prior.resolution_notes
      from public.tickets prior
      join public.service_teams team on team.id = prior.service_team_id
      where prior.requester_id = requester and prior.asset_id = p_asset_id
        and prior.status::text in ('resolved', 'closed')
        and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
        and (p_team_slug is null or team.slug = p_team_slug)
      order by coalesce(prior.resolved_at, prior.closed_at) desc
      limit 3;
  else
    return query
      select prior.id, prior.ticket_no, prior.title, coalesce(prior.resolved_at, prior.closed_at), prior.resolution_notes
      from public.tickets prior
      join public.service_teams team on team.id = prior.service_team_id
      where prior.requester_id = requester and prior.status::text in ('resolved', 'closed')
        and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
        and (p_team_slug is null or team.slug = p_team_slug)
        and ((p_service_category is not null and prior.service_category::text = p_service_category)
          or (p_ccg_request_type is not null and (
            prior.ccg_request_type::text = p_ccg_request_type
            or p_ccg_request_type = any(coalesce(prior.ccg_request_types, array[prior.ccg_request_type]))
          )))
        and to_tsvector('simple', coalesce(prior.title, '')) @@ terms
      order by coalesce(prior.resolved_at, prior.closed_at) desc
      limit 3;
  end if;
end $$;

create or replace function public.prepare_repeated_ticket()
returns trigger language plpgsql security definer set search_path = '' as $$
declare prior_count integer := 0; threshold integer; window_days integer; terms tsquery;
begin
  select repeat_threshold, repeat_match_window_days into threshold, window_days
    from public.ticket_automation_config where id;

  if new.asset_id is not null then
    select count(*)::integer into prior_count
    from public.tickets prior
    where prior.asset_id = new.asset_id
      and prior.status::text in ('resolved', 'closed')
      and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90));
  end if;

  if prior_count = 0 then
    terms := plainto_tsquery('simple', left(coalesce(new.title, ''), 200));
    if numnode(terms) > 0 then
      select count(*)::integer into prior_count
      from public.tickets prior
      where prior.requester_id = new.requester_id and prior.status::text in ('resolved', 'closed')
        and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
        and ((new.ccg_request_type is not null and (
              prior.ccg_request_type = new.ccg_request_type
              or coalesce(new.ccg_request_types, array[new.ccg_request_type]) && coalesce(prior.ccg_request_types, array[prior.ccg_request_type])
            ))
          or (new.ccg_request_type is null and new.service_category is not null and prior.service_category = new.service_category))
        and to_tsvector('simple', coalesce(prior.title, '')) @@ terms;
    end if;
  end if;

  new.repeat_count := coalesce(prior_count, 0);
  new.recurring_problem := coalesce(prior_count, 0) >= coalesce(threshold, 3);
  return new;
end $$;

create or replace function public.link_repeated_ticket()
returns trigger language plpgsql security definer set search_path = '' as $$
declare previous_id bigint; window_days integer; terms tsquery;
begin
  select repeat_match_window_days into window_days from public.ticket_automation_config where id;
  if new.asset_id is not null then
    select prior.id into previous_id
    from public.tickets prior
    where prior.requester_id = new.requester_id and prior.id <> new.id
      and prior.asset_id = new.asset_id and prior.status::text in ('resolved', 'closed')
      and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
    order by coalesce(prior.resolved_at, prior.closed_at) desc limit 1;
  end if;

  if previous_id is null then
    terms := plainto_tsquery('simple', left(coalesce(new.title, ''), 200));
    if numnode(terms) > 0 then
      select prior.id into previous_id
      from public.tickets prior
      where prior.requester_id = new.requester_id and prior.id <> new.id
        and prior.status::text in ('resolved', 'closed')
        and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
        and ((new.ccg_request_type is not null and (
              prior.ccg_request_type = new.ccg_request_type
              or coalesce(new.ccg_request_types, array[new.ccg_request_type]) && coalesce(prior.ccg_request_types, array[prior.ccg_request_type])
            ))
          or (new.ccg_request_type is null and new.service_category is not null and prior.service_category = new.service_category))
        and to_tsvector('simple', coalesce(prior.title, '')) @@ terms
      order by coalesce(prior.resolved_at, prior.closed_at) desc limit 1;
    end if;
  end if;

  if previous_id is not null then
    insert into public.ticket_links(ticket_id, related_ticket_id, created_by)
      values(least(new.id, previous_id), greatest(new.id, previous_id), new.requester_id)
      on conflict do nothing;
  end if;
  return new;
end $$;

create or replace function public.notify_ticket_participants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient_ids uuid[];
  notification_type text;
  notification_message text;
  assignee_name text;
  requester_department_name text;
begin
  if tg_op = 'INSERT' then
    notification_type := 'ticket_submitted';
    notification_message := 'Ticket ' || new.ticket_no || ' was submitted'
      || case when new.approval_status = 'pending' then ' and is awaiting project approval.' else '.' end;
    select department.name into requester_department_name
      from public.requester_departments department
      where department.id = new.requester_department_id;
    notification_message := notification_message
      || case when requester_department_name is not null
        then ' Requester department: ' || requester_department_name || '.' else '' end
      || case when nullif(btrim(new.location_snapshot), '') is not null
        then ' Location: ' || btrim(new.location_snapshot) || '.' else '' end;
    recipient_ids := array[new.requester_id, new.assigned_to];
  elsif new.approval_status is distinct from old.approval_status
        and new.approval_status in ('approved', 'rejected') then
    notification_type := case when new.approval_status = 'approved' then 'ticket_approved' else 'ticket_rejected' end;
    notification_message := 'Ticket ' || new.ticket_no || ' was ' || new.approval_status
      || case when new.approval_status = 'rejected' and nullif(btrim(new.approval_comment), '') is not null
        then ': ' || btrim(new.approval_comment) else '.' end;
    recipient_ids := array[new.requester_id, new.assigned_to];
  elsif new.status is distinct from old.status and new.status = 'resolved' then
    notification_type := 'ticket_updated';
    notification_message := 'Ticket ' || new.ticket_no || ' has been resolved. Please review the resolution.';
    recipient_ids := array[new.requester_id, new.assigned_to];
  elsif new.status is distinct from old.status and new.status = 'rejected' then
    notification_type := 'ticket_rejected';
    notification_message := 'Ticket ' || new.ticket_no || ' was rejected'
      || case when nullif(btrim(new.resolution_notes), '') is not null
        then ': ' || btrim(new.resolution_notes) else '.' end;
    recipient_ids := array[new.requester_id, new.assigned_to];
  elsif new.assigned_to is distinct from old.assigned_to then
    if new.assigned_to is null then
      notification_type := 'ticket_updated';
      notification_message := 'Ticket ' || new.ticket_no || ' is no longer assigned to an employee.';
      recipient_ids := array[new.requester_id];
    else
      select nullif(btrim(profile.full_name), '')
        into assignee_name
      from public.profiles profile
      where profile.id = new.assigned_to;

      select department.name
        into requester_department_name
      from public.requester_departments department
      where department.id = new.requester_department_id;

      if new.assigned_to is distinct from new.requester_id then
        insert into public.notifications (user_id, ticket_id, type, message, dedupe_key)
        select new.assigned_to, new.id, 'ticket_assigned',
          'Ticket ' || new.ticket_no || ' was assigned to you.'
            || case when requester_department_name is not null
              then ' Requester department: ' || requester_department_name || '.' else '' end
            || case when nullif(btrim(new.location_snapshot), '') is not null
              then ' Location: ' || btrim(new.location_snapshot) || '.' else '' end,
          'ticket:' || new.id::text || ':' || txid_current()::text || ':ticket_assigned:' || new.assigned_to::text
        where public.notification_is_enabled(new.assigned_to, 'ticket_assigned')
        on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
      end if;
      if new.requester_id is distinct from new.assigned_to then
        insert into public.notifications (user_id, ticket_id, type, message, dedupe_key)
        select new.requester_id, new.id, 'ticket_updated',
          'Ticket ' || new.ticket_no || ' is now assigned to '
            || coalesce(assignee_name, 'a service team member') || '.',
          'ticket:' || new.id::text || ':' || txid_current()::text || ':ticket_updated:' || new.requester_id::text
        where public.notification_is_enabled(new.requester_id, 'ticket_updated')
        on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
      end if;
      return new;
    end if;
  elsif new.status is distinct from old.status
        or new.title is distinct from old.title
        or new.description is distinct from old.description
        or new.priority is distinct from old.priority
        or new.discipline_id is distinct from old.discipline_id
        or new.category_id is distinct from old.category_id
        or new.due_date is distinct from old.due_date
        or new.resolution_notes is distinct from old.resolution_notes
        or new.request_type is distinct from old.request_type
        or new.is_confidential is distinct from old.is_confidential then
    notification_type := 'ticket_updated';
    notification_message := 'Ticket ' || new.ticket_no || ' was updated'
      || case when new.status is distinct from old.status then ' (status: ' || new.status::text || ').' else '.' end;
    recipient_ids := array[new.requester_id, new.assigned_to];
  else
    return new;
  end if;

  insert into public.notifications (user_id, ticket_id, type, message, dedupe_key)
  select distinct recipient_id, new.id, notification_type, notification_message,
    'ticket:' || new.id::text || ':' || txid_current()::text || ':' || notification_type || ':' || recipient_id::text
  from unnest(recipient_ids) as recipients(recipient_id)
  where recipient_id is not null
    and public.notification_is_enabled(recipient_id, notification_type)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  return new;
end;
$$;

revoke all on function public.find_similar_resolved_tickets(text, text, bigint, text, text) from public, anon;
grant execute on function public.find_similar_resolved_tickets(text, text, bigint, text, text) to authenticated;

commit;

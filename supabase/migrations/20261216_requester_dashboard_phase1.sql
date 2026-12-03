begin;

alter table public.ticket_automation_config
  add column if not exists repeat_match_window_days integer not null default 90
    check (repeat_match_window_days between 1 and 365);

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
  return query
    select prior.id, prior.ticket_no, prior.title, coalesce(prior.resolved_at, prior.closed_at), prior.resolution_notes
    from public.tickets prior
    join public.service_teams team on team.id = prior.service_team_id
    where prior.requester_id = requester and prior.status::text in ('resolved', 'closed')
      and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
      and (p_team_slug is null or team.slug = p_team_slug)
      and (p_service_category is not null and prior.service_category::text = p_service_category
        or p_ccg_request_type is not null and prior.ccg_request_type::text = p_ccg_request_type)
      and (p_asset_id is null or prior.asset_id = p_asset_id)
      and to_tsvector('simple', coalesce(prior.title, '')) @@ terms
    order by coalesce(prior.resolved_at, prior.closed_at) desc
    limit 3;
end $$;
revoke all on function public.find_similar_resolved_tickets(text, text, bigint, text, text) from public, anon;
grant execute on function public.find_similar_resolved_tickets(text, text, bigint, text, text) to authenticated;

create or replace function public.prepare_repeated_ticket()
returns trigger language plpgsql security definer set search_path = '' as $$
declare prior_count integer; threshold integer; window_days integer; terms tsquery;
begin
  select repeat_threshold, repeat_match_window_days into threshold, window_days
    from public.ticket_automation_config where id;
  terms := plainto_tsquery('simple', left(coalesce(new.title, ''), 200));
  select count(*)::integer into prior_count from public.tickets prior
  where prior.requester_id = new.requester_id and prior.status::text in ('resolved', 'closed')
    and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
    and (new.asset_id is null or prior.asset_id = new.asset_id)
    and ((new.service_category is not null and prior.service_category = new.service_category)
      or (new.ccg_request_type is not null and prior.ccg_request_type = new.ccg_request_type))
    and numnode(terms) > 0 and to_tsvector('simple', coalesce(prior.title, '')) @@ terms;
  new.repeat_count := coalesce(prior_count, 0);
  new.recurring_problem := coalesce(prior_count, 0) >= coalesce(threshold, 3);
  return new;
end $$;

create or replace function public.link_repeated_ticket()
returns trigger language plpgsql security definer set search_path = '' as $$
declare previous_id bigint; window_days integer; terms tsquery;
begin
  select repeat_match_window_days into window_days from public.ticket_automation_config where id;
  terms := plainto_tsquery('simple', left(coalesce(new.title, ''), 200));
  select prior.id into previous_id from public.tickets prior
  where prior.requester_id = new.requester_id and prior.id <> new.id
    and prior.status::text in ('resolved', 'closed')
    and coalesce(prior.resolved_at, prior.closed_at) >= now() - make_interval(days => coalesce(window_days, 90))
    and (new.asset_id is null or prior.asset_id = new.asset_id)
    and ((new.service_category is not null and prior.service_category = new.service_category)
      or (new.ccg_request_type is not null and prior.ccg_request_type = new.ccg_request_type))
    and numnode(terms) > 0 and to_tsvector('simple', coalesce(prior.title, '')) @@ terms
  order by coalesce(prior.resolved_at, prior.closed_at) desc limit 1;
  if previous_id is not null then
    insert into public.ticket_links(ticket_id, related_ticket_id, created_by)
      values(least(new.id, previous_id), greatest(new.id, previous_id), new.requester_id)
      on conflict do nothing;
  end if;
  return new;
end $$;

commit;

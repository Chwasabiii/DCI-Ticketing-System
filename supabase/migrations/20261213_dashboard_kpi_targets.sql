begin;

create table public.ticket_kpi_targets (
  id boolean primary key default true check (id),
  first_response_hours numeric(8,2) not null default 4 check (first_response_hours > 0),
  average_resolution_hours numeric(8,2) not null default 24 check (average_resolution_hours > 0),
  sla_compliance_rate numeric(5,4) not null default 0.95 check (sla_compliance_rate between 0 and 1),
  overdue_count integer not null default 0 check (overdue_count >= 0),
  repeat_rate numeric(5,4) not null default 0.05 check (repeat_rate between 0 and 1),
  tickets_per_agent numeric(8,2) not null default 10 check (tickets_per_agent >= 0),
  backlog_count integer not null default 10 check (backlog_count >= 0),
  updated_at timestamptz not null default now()
);
insert into public.ticket_kpi_targets(id) values (true) on conflict (id) do nothing;
alter table public.ticket_kpi_targets enable row level security;
grant select on public.ticket_kpi_targets to authenticated;
grant select, insert, update, delete on public.ticket_kpi_targets to service_role;
create policy "KPI targets readable by staff" on public.ticket_kpi_targets for select to authenticated
  using (public.current_side() in ('employee','admin'));

commit;

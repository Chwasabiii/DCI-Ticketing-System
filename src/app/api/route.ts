import { NextResponse } from "next/server";
import { getAgentAvailability, getAssets, getCurrentContext, getDashboardTickets, getOnlineProviderCount, getRequesterDepartments, getServiceTeams, getTicketAutomationSettings, getTicketSlaPolicies } from "@/lib/data";
import { setAgentAvailability } from "@/lib/actions";
import { createClient } from "@/lib/supabase/server";
import { calculateTicketKpis, groupTicketKpisByRequesterDepartment, type KpiTicket } from "@/lib/ticket-automation";
import { calculateDashboardInsights } from "@/lib/dashboard-insights";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const resource = params.get("resource");
  const { profile } = await getCurrentContext();
  if (!profile || profile.status !== "active") return NextResponse.json({ error: "Sign in to view availability." }, { status: 401 });
  if (resource === "online-provider-count") {
    try {
      return NextResponse.json({ count: await getOnlineProviderCount() }, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
      return NextResponse.json({ error: "Online provider count is not available." }, { status: 503 });
    }
  }
  if (profile.user_side === "client") return NextResponse.json({ error: "Staff access required." }, { status: 403 });
  if (resource === "dashboard-insights") {
    const requestedDays = params.get("days") ?? "30";
    if (!(["30", "90", "365"] as const).includes(requestedDays as "30" | "90" | "365")) return NextResponse.json({ error: "Choose a 30, 90, or 365 day period." }, { status: 400 });
    let serviceTeamId: number | undefined;
    const requestedTeam = params.get("team");
    if (profile.user_side === "employee") {
      serviceTeamId = profile.service_team_id ?? -1;
    } else if (requestedTeam) {
      if (!/^\d+$/.test(requestedTeam)) return NextResponse.json({ error: "Invalid service team filter." }, { status: 400 });
      const teams = await getServiceTeams();
      const selectedTeam = teams.find((team) => team.id === Number(requestedTeam));
      if (!selectedTeam) return NextResponse.json({ error: "Service team not found." }, { status: 404 });
      serviceTeamId = selectedTeam.id;
    }
    const requestedDepartment = params.get("requester_department_id");
    let requesterDepartmentFilter: number | "none" | undefined;
    if (requestedDepartment === "none") {
      requesterDepartmentFilter = "none";
    } else if (requestedDepartment) {
      if (!/^\d+$/.test(requestedDepartment) || !Number.isSafeInteger(Number(requestedDepartment))) {
        return NextResponse.json({ error: "Invalid requester department filter." }, { status: 400 });
      }
      const departments = await getRequesterDepartments({ includeInactive: true });
      const selectedDepartment = departments.find((department) => department.id === Number(requestedDepartment));
      if (!selectedDepartment) return NextResponse.json({ error: "Requester department not found." }, { status: 404 });
      requesterDepartmentFilter = selectedDepartment.id;
    }
    try {
      const [tickets, availability, assets, policies, settings] = await Promise.all([
        getDashboardTickets(serviceTeamId, requesterDepartmentFilter),
        getAgentAvailability(serviceTeamId),
        getAssets(),
        getTicketSlaPolicies(),
        getTicketAutomationSettings()
      ]);
      const insights = calculateDashboardInsights({
        tickets,
        agents: availability.map((agent) => ({
          id: agent.user_id,
          name: agent.profiles.full_name ?? "Service provider",
          status: agent.status as "available" | "busy" | "offline" | "on_leave",
          lastSeenAt: agent.last_seen_at,
          teamId: agent.profiles.service_team_id
        })),
        assets,
        policies,
        maxOpenTickets: settings.maxOpenTickets,
        repeatThreshold: settings.repeatThreshold,
        periodDays: Number(requestedDays)
      });
      return NextResponse.json(insights, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
      return NextResponse.json({ error: "Could not load dashboard insights." }, { status: 503 });
    }
  }
  if (resource === "kpis") {
    const from = params.get("from"); const to = params.get("to"); const agent = params.get("agent"); const category = params.get("category");
    const categories = ["hardware", "software", "network", "microsoft", "security", "other_services", "unit_rate", "vendor_list", "tor_contracts"];
    const isDate = (date: string | null) => {
      if (!date) return true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
      const parsed = Date.parse(`${date}T00:00:00Z`);
      return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date;
    };
    if (!isDate(from) || !isDate(to) || (from && to && from > to) || (agent && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(agent)) || (category && !categories.includes(category))) return NextResponse.json({ error: "Invalid KPI filter." }, { status: 400 });
    let serviceTeamId: number | undefined;
    const requestedTeam = params.get("team");
    if (profile.user_side === "employee") {
      serviceTeamId = profile.service_team_id ?? -1;
    } else if (requestedTeam) {
      if (!/^\d+$/.test(requestedTeam) || !Number.isSafeInteger(Number(requestedTeam))) return NextResponse.json({ error: "Invalid service team filter." }, { status: 400 });
      const teams = await getServiceTeams({ inScopeOnly: true });
      const selectedTeam = teams.find((team) => team.id === Number(requestedTeam));
      if (!selectedTeam) return NextResponse.json({ error: "Service team not found." }, { status: 404 });
      serviceTeamId = selectedTeam.id;
    }
    const requestedDepartment = params.get("requester_department_id");
    let requesterDepartmentFilter: number | "none" | undefined;
    if (requestedDepartment === "none") {
      requesterDepartmentFilter = "none";
    } else if (requestedDepartment) {
      if (!/^\d+$/.test(requestedDepartment) || !Number.isSafeInteger(Number(requestedDepartment))) {
        return NextResponse.json({ error: "Invalid requester department filter." }, { status: 400 });
      }
      const departments = await getRequesterDepartments({ includeInactive: true });
      const selectedDepartment = departments.find((department) => department.id === Number(requestedDepartment));
      if (!selectedDepartment) return NextResponse.json({ error: "Requester department not found." }, { status: 404 });
      requesterDepartmentFilter = selectedDepartment.id;
    }
    const now = Date.now();
    const toDate = to ? new Date(`${to}T00:00:00Z`) : new Date(new Date(now).toISOString().slice(0, 10) + "T00:00:00Z");
    const fromDate = from ? new Date(`${from}T00:00:00Z`) : new Date(toDate.getTime() - 29 * 86_400_000);
    const periodDays = Math.floor((toDate.getTime() - fromDate.getTime()) / 86_400_000) + 1;
    if (periodDays < 1 || periodDays > 366 || toDate.getTime() > Date.parse(new Date(now).toISOString().slice(0, 10) + "T00:00:00Z")) return NextResponse.json({ error: "Choose a KPI date range up to today and no longer than 366 days." }, { status: 400 });
    const previousFrom = new Date(fromDate.getTime() - periodDays * 86_400_000);
    const endExclusive = new Date(toDate.getTime() + 86_400_000);
    const supabase = await createClient();
    const data: KpiTicket[] = [];
    for (let offset = 0; ; offset += 1000) {
      let query = supabase.from("tickets").select("status,priority,assigned_to,created_at,first_response_at,resolved_at,due_date,reopened_at,service_category,repeat_count,ccg_request_type,ccg_stage_due_at,requester_department_id,asset_id,asset:assets(property_number,asset_type)").range(offset, offset + 999);
      query = query.gte("created_at", previousFrom.toISOString()).lt("created_at", endExclusive.toISOString());
      if (serviceTeamId !== undefined) query = query.eq("service_team_id", serviceTeamId);
      if (requesterDepartmentFilter === "none") query = query.is("requester_department_id", null);
      else if (requesterDepartmentFilter !== undefined) query = query.eq("requester_department_id", requesterDepartmentFilter);
      if (agent) query = query.eq("assigned_to", agent);
      if (category && categories.indexOf(category) < 6) query = query.eq("service_category", category);
      if (category && categories.indexOf(category) >= 6) query = query.or(`ccg_request_type.eq.${category},ccg_request_types.cs.{${category}}`);
      const { data: page, error } = await query;
      if (error) return NextResponse.json({ error: "Could not calculate KPI metrics." }, { status: 503 });
      data.push(...(page ?? []));
      if (!page || page.length < 1000) break;
    }
    let policies;
    try { policies = await getTicketSlaPolicies(); } catch { return NextResponse.json({ error: "Could not load SLA targets." }, { status: 503 }); }
    let agentQuery = supabase.from("profiles").select("id").eq("user_side", "employee").eq("status", "active");
    if (serviceTeamId !== undefined) agentQuery = agentQuery.eq("service_team_id", serviceTeamId);
    const [{ data: targets, error: targetsError }, { data: agentRows, error: agentsError }, { data: departmentRows, error: departmentsError }] = await Promise.all([
      supabase.from("ticket_kpi_targets").select("first_response_hours,average_resolution_hours,sla_compliance_rate,overdue_count,repeat_rate,tickets_per_agent,backlog_count").eq("id", true).maybeSingle(),
      agentQuery,
      supabase.from("requester_departments").select("id,name")
    ]);
    if (targetsError || agentsError || departmentsError || !targets) return NextResponse.json({ error: "Could not load KPI targets, team membership, or requester departments." }, { status: 503 });
    const currentTickets = data.filter((ticket) => Date.parse(ticket.created_at ?? "") >= fromDate.getTime());
    const previousTickets = data.filter((ticket) => Date.parse(ticket.created_at ?? "") < fromDate.getTime());
    const kpis = calculateTicketKpis(currentTickets, policies, now);
    const previousKpis = calculateTicketKpis(previousTickets, policies, fromDate.getTime() - 1);
    const departmentBreakdown = groupTicketKpisByRequesterDepartment(
      currentTickets,
      new Map((departmentRows ?? []).map((department) => [department.id, department.name])),
      policies,
      now
    );
    const activeAgentCount = agent ? 1 : Math.max(1, agentRows?.length ?? 0);
    const metricKeys = ["firstResponseHours", "averageResolutionHours", "slaComplianceRate", "overdueCount", "repeatRate", "ticketsPerAgent", "backlog"] as const;
    const series: Record<(typeof metricKeys)[number], Array<number | null>> = {
      firstResponseHours: [], averageResolutionHours: [], slaComplianceRate: [], overdueCount: [], repeatRate: [], ticketsPerAgent: [], backlog: []
    };
    for (let index = 0; index < periodDays; index += 1) {
      const start = fromDate.getTime() + index * 86_400_000;
      const end = Math.min(start + 86_400_000, now);
      const dayTickets = currentTickets.filter((ticket) => {
        const created = Date.parse(ticket.created_at ?? "");
        return created >= start && created < start + 86_400_000;
      });
      const dayKpis = calculateTicketKpis(dayTickets, policies, end);
      series.firstResponseHours.push(dayKpis.firstResponseHours);
      series.averageResolutionHours.push(dayKpis.averageResolutionHours);
      series.slaComplianceRate.push(dayKpis.slaComplianceRate);
      series.overdueCount.push(dayKpis.overdueCount);
      series.repeatRate.push(dayKpis.reopenRate);
      series.ticketsPerAgent.push(Object.values(dayKpis.handledPerAgent).reduce((sum, count) => sum + count, 0) / activeAgentCount);
      series.backlog.push(dayKpis.backlog);
    }
    const previousHandled = Object.values(previousKpis.handledPerAgent).reduce((sum, count) => sum + count, 0) / activeAgentCount;
    const currentHandled = Object.values(kpis.handledPerAgent).reduce((sum, count) => sum + count, 0) / activeAgentCount;
    const serializeKpis = (values: ReturnType<typeof calculateTicketKpis>, ticketsPerAgent: number) => ({
      ...values,
      repeatRate: values.reopenRate,
      ticketsPerAgent
    });
    return NextResponse.json({
      kpis: serializeKpis(kpis, currentHandled),
      previousKpis: serializeKpis(previousKpis, previousHandled),
      series,
      targets,
      departmentBreakdown,
      period: { from: fromDate.toISOString().slice(0, 10), to: toDate.toISOString().slice(0, 10) }
    }, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (resource !== "agent-availability") return NextResponse.json({ error: "Set resource=agent-availability or resource=kpis." }, { status: 400 });
  try { return NextResponse.json({ agents: await getAgentAvailability(profile.user_side === "employee" ? profile.service_team_id : undefined) }, { headers: { "Cache-Control": "private, no-store" } }); }
  catch { return NextResponse.json({ error: "Availability is not available." }, { status: 503 }); }
}

export async function POST(request: Request) {
  const { profile } = await getCurrentContext();
  if (!profile || profile.status !== "active") return NextResponse.json({ error: "Sign in to update availability." }, { status: 401 });
  if (profile.user_side !== "employee") return NextResponse.json({ error: "Only service providers can update availability." }, { status: 403 });
  let status: unknown;
  try { status = (await request.json() as { status?: unknown }).status; } catch { return NextResponse.json({ error: "Invalid request body." }, { status: 400 }); }
  if (status !== undefined) return NextResponse.json({ error: "Online status is managed automatically when service providers sign in and out." }, { status: 403 });
  const form = new FormData();
  const result = await setAgentAvailability(form);
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ status: result.success }, { headers: { "Cache-Control": "private, no-store" } });
}

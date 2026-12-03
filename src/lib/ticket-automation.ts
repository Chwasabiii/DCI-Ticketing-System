import type { AgentAvailabilityStatus, Ticket, TicketSlaPolicy } from "@/lib/types";
import { addBusinessDays } from "./utils";

export type AgentLoad = { id: string; status: AgentAvailabilityStatus; openTickets: number; teamId: number | null };

export function availabilityForWorkload(current: AgentAvailabilityStatus, openTickets: number, maxOpenTickets: number): AgentAvailabilityStatus {
  if (current === "offline" || current === "on_leave") return current;
  return openTickets >= maxOpenTickets ? "busy" : current === "busy" ? "available" : current;
}

export function chooseReassignmentAgent(agents: AgentLoad[], currentAssignee: string | null, teamId: number | null) {
  return agents
    .filter((agent) => agent.status === "available" && agent.id !== currentAssignee && (teamId === null || agent.teamId === teamId))
    .sort((left, right) => left.openTickets - right.openTickets || left.id.localeCompare(right.id))[0]?.id ?? null;
}

export function makeOverdueReassignmentDecision(input: { status: string; dueAt: string | null; hasPriorReassignment: boolean }, agents: AgentLoad[], currentAssignee: string | null, teamId: number | null, now = Date.now()) {
  const isOpen = !["resolved", "closed", "rejected"].includes(input.status);
  const overdue = isOpen && input.dueAt !== null && Date.parse(input.dueAt) <= now;
  if (!overdue) return { overdue: false, agentId: null };
  if (input.hasPriorReassignment) return { overdue: true, agentId: null };
  return { overdue: true, agentId: chooseReassignmentAgent(agents, currentAssignee, teamId) };
}

export function findRepeatTicket(tickets: Ticket[], requesterId: string, category: string | null, assetId: number | null, title?: string) {
  const resolvedByRequester = tickets.filter((ticket) =>
    ticket.requester_id === requesterId && ["resolved", "closed"].includes(ticket.status)
  );
  const resolvedByAsset = tickets.filter((ticket) =>
    ["resolved", "closed"].includes(ticket.status)
  );
  const newestFirst = (left: Ticket, right: Ticket) =>
    Date.parse(right.resolved_at ?? right.created_at ?? "") - Date.parse(left.resolved_at ?? left.created_at ?? "");
  const assetMatch = assetId === null
    ? null
    : resolvedByAsset.filter((ticket) => ticket.asset_id === assetId).sort(newestFirst)[0];
  if (assetMatch) return assetMatch;
  const titleTerms = title?.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return resolvedByRequester
    .filter((ticket) => category !== null && (ticket.service_category === category || ticket.ccg_request_type === category))
    .filter((ticket) => titleTerms.length === 0 || titleTerms.every((term) => (ticket.title ?? "").toLocaleLowerCase().includes(term)))
    .sort(newestFirst)[0] ?? null;
}

export type KpiTicket = Pick<Ticket, "status" | "priority" | "assigned_to" | "created_at" | "first_response_at" | "resolved_at" | "due_date" | "reopened_at" | "service_category" | "ccg_request_type" | "ccg_stage_due_at" | "requester_department_id" | "asset_id"> & {
  repeat_count?: number;
  asset?: Array<{ property_number?: string | null; asset_type?: string | null }> | null;
};

export type RequesterDepartmentKpi = {
  departmentId: number | null;
  departmentName: string;
  ticketCount: number;
  averageResolutionHours: number | null;
  slaComplianceRate: number | null;
  assetReferences: string[];
};

// First response and resolution use elapsed calendar time. SLA compliance is resolved before due_date.
// Repeat/reopen rate counts repeat-linked tickets or tickets with reopened_at; backlog excludes resolved, closed, and rejected.
export function calculateTicketKpis(tickets: KpiTicket[], policies: TicketSlaPolicy[] = [], now = Date.now()) {
  const dueDate = (ticket: KpiTicket) => {
    if (ticket.ccg_request_type) return ticket.status === "waiting_for_info" || !ticket.ccg_stage_due_at ? Number.NaN : Date.parse(ticket.ccg_stage_due_at);
    if (ticket.due_date) return Date.parse(ticket.due_date);
    const startedAt = ticket.reopened_at ?? ticket.created_at;
    const group = ticket.priority === "high" || ticket.priority === "urgent" ? "high" : "standard";
    const days = policies.find((policy) => policy.priority_group === group)?.resolution_business_days;
    return startedAt && days ? addBusinessDays(Date.parse(startedAt), days, policies[0]?.holiday_dates ?? []) : Number.NaN;
  };
  const resolved = tickets.filter((ticket) => ticket.resolved_at);
  const responseHours = tickets.filter((ticket) => ticket.created_at && ticket.first_response_at)
    .map((ticket) => (Date.parse(ticket.first_response_at!) - Date.parse(ticket.created_at!)) / 3_600_000);
  const resolutionHours = resolved.filter((ticket) => ticket.created_at)
    .map((ticket) => (Date.parse(ticket.resolved_at!) - Date.parse(ticket.created_at!)) / 3_600_000);
  const resolvedDueDates = resolved.map((ticket) => ({ ticket, due: dueDate(ticket) })).filter(({ due }) => Number.isFinite(due));
  const unresolved = tickets.filter((ticket) => !["resolved", "closed", "rejected"].includes(ticket.status));
  const avg = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  return {
    firstResponseHours: avg(responseHours), averageResolutionHours: avg(resolutionHours),
    slaComplianceRate: resolvedDueDates.length ? resolvedDueDates.filter(({ ticket, due }) => Date.parse(ticket.resolved_at!) <= due).length / resolvedDueDates.length : null,
    overdueCount: unresolved.filter((ticket) => dueDate(ticket) < now).length,
    reopenRate: tickets.length ? tickets.filter((ticket) => ticket.reopened_at || (ticket.repeat_count ?? 0) > 0).length / tickets.length : null,
    handledPerAgent: Object.fromEntries(tickets.filter((ticket) => ticket.assigned_to).reduce((counts, ticket) => counts.set(ticket.assigned_to!, (counts.get(ticket.assigned_to!) ?? 0) + 1), new Map<string, number>())),
    backlog: unresolved.length
  };
}

export function groupTicketKpisByRequesterDepartment(
  tickets: KpiTicket[],
  departmentNames: ReadonlyMap<number, string>,
  policies: TicketSlaPolicy[] = [],
  now = Date.now()
): RequesterDepartmentKpi[] {
  const grouped = new Map<number | null, KpiTicket[]>();
  for (const ticket of tickets) {
    const departmentId = ticket.requester_department_id ?? null;
    const group = grouped.get(departmentId) ?? [];
    group.push(ticket);
    grouped.set(departmentId, group);
  }
  return [...grouped.entries()].map(([departmentId, group]) => {
    const metrics = calculateTicketKpis(group, policies, now);
    const assetReferences = [...new Set(group.flatMap((ticket) => {
      if (ticket.asset?.[0]?.property_number) return [ticket.asset[0].property_number];
      return ticket.asset_id ? [`Asset ${ticket.asset_id}`] : [];
    }))].sort();
    return {
      departmentId,
      departmentName: departmentId === null ? "Department not set" : departmentNames.get(departmentId) ?? `Department ${departmentId}`,
      ticketCount: group.length,
      averageResolutionHours: metrics.averageResolutionHours,
      slaComplianceRate: metrics.slaComplianceRate,
      assetReferences
    };
  }).sort((left, right) => right.ticketCount - left.ticketCount || left.departmentName.localeCompare(right.departmentName));
}

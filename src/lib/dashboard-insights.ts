import type { Asset, Priority, Ticket } from "./types";
import type { AgentAvailabilityStatus, TicketSlaPolicy } from "./types";
import { addBusinessDays, getCcgDeadlineIndicators, getTicketSlaIndicators } from "./utils";

export type DashboardAlert = {
  kind: "overdue" | "no-agents" | "unassigned";
  message: string;
  view: "overdue" | "unassigned" | "all";
};

export function getDashboardAlert(input: {
  overdue: number;
  unassigned: number;
  availableAgents: number;
  openTickets: number;
}): DashboardAlert | null {
  if (input.overdue > 0) {
    const noAgents = input.availableAgents === 0 && input.openTickets > 0;
    return {
      kind: "overdue",
      message: `${input.overdue} overdue ticket${input.overdue === 1 ? "" : "s"}${noAgents ? "; no agents are available" : ""}.`,
      view: "overdue"
    };
  }
  if (input.availableAgents === 0 && input.openTickets > 0) {
    return { kind: "no-agents", message: "No agents are available while tickets are open.", view: "all" };
  }
  if (input.unassigned > 0) {
    return { kind: "unassigned", message: `${input.unassigned} ticket${input.unassigned === 1 ? " is" : "s are"} unassigned.`, view: "unassigned" };
  }
  return null;
}

export type AttentionTicket = Ticket & { isOverdue: boolean; deadlineAt: number | null };

const priorityOrder: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

export function rankAttentionTickets<T extends AttentionTicket>(tickets: T[], limit = 5) {
  return [...tickets].sort((left, right) =>
    Number(right.isOverdue) - Number(left.isOverdue)
    || priorityOrder[(left.priority in priorityOrder ? left.priority : "low") as Priority]
      - priorityOrder[(right.priority in priorityOrder ? right.priority : "low") as Priority]
    || Number(!right.assigned_to) - Number(!left.assigned_to)
    || (left.deadlineAt ?? Number.POSITIVE_INFINITY) - (right.deadlineAt ?? Number.POSITIVE_INFINITY)
    || Date.parse(left.created_at ?? "") - Date.parse(right.created_at ?? "")
  ).slice(0, limit);
}

export type RecurringIssueGroup = {
  key: string;
  label: string;
  kind: "category" | "asset";
  ticketCount: number;
  repeatCount: number;
  needsPermanentFix: boolean;
  ticketIds: Array<string | number>;
};

export function groupRecurringIssues(tickets: Ticket[], assets: Asset[], threshold: number): RecurringIssueGroup[] {
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const groups = new Map<string, RecurringIssueGroup>();
  const add = (key: string, label: string, kind: RecurringIssueGroup["kind"], ticket: Ticket) => {
    const group = groups.get(key) ?? { key, label, kind, ticketCount: 0, repeatCount: 0, needsPermanentFix: false, ticketIds: [] };
    group.ticketCount += 1;
    group.repeatCount += Math.max(1, ticket.repeat_count ?? 0);
    group.needsPermanentFix = group.repeatCount >= threshold;
    group.ticketIds.push(ticket.id);
    groups.set(key, group);
  };

  for (const ticket of tickets) {
    if (!ticket.recurring_problem && !(ticket.repeat_count && ticket.repeat_count > 0)) continue;
    const category = ticket.ccg_request_type ?? ticket.service_category;
    if (category) add(`category:${category}`, category.replaceAll("_", " "), "category", ticket);
    if (ticket.asset_id) {
      const asset = assetById.get(ticket.asset_id);
      add(`asset:${ticket.asset_id}`, asset?.property_number ?? `Asset ${ticket.asset_id}`, "asset", ticket);
    }
  }
  return [...groups.values()].sort((left, right) => right.repeatCount - left.repeatCount || left.label.localeCompare(right.label));
}

export type ProblemAsset = { asset: Asset; ticketCount: number; ageDays: number | null };

export function rankProblemAssets(tickets: Ticket[], assets: Asset[], now: number, limit = 5, repeatThreshold = 3): ProblemAsset[] {
  const counts = new Map<number, number>();
  for (const ticket of tickets) {
    if (ticket.asset_id && (ticket.recurring_problem || (ticket.repeat_count ?? 0) >= repeatThreshold)) {
      counts.set(ticket.asset_id, (counts.get(ticket.asset_id) ?? 0) + 1);
    }
  }
  return assets.flatMap((asset) => {
    const ticketCount = counts.get(asset.id) ?? 0;
    if (!ticketCount) return [];
    const purchased = asset.date_purchased ? Date.parse(`${asset.date_purchased}T00:00:00Z`) : Number.NaN;
    return [{ asset, ticketCount, ageDays: Number.isFinite(purchased) ? Math.max(0, Math.floor((now - purchased) / 86_400_000)) : null }];
  }).sort((left, right) => right.ticketCount - left.ticketCount || left.asset.property_number.localeCompare(right.asset.property_number)).slice(0, limit);
}

export function percentChange(current: number | null, previous: number | null) {
  if (current === null || previous === null || !Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export type DashboardAgent = { id: string; name: string; status: AgentAvailabilityStatus; lastSeenAt: string | null; teamId: number | null };
export type DashboardWorkload = DashboardAgent & { openTickets: number; oldestOpenAgeMs: number | null; atCapacity: boolean };

function getAttentionDeadline(ticket: Ticket, policies: TicketSlaPolicy[]) {
  if (ticket.ccg_request_type) return ticket.ccg_stage_due_at ? Date.parse(ticket.ccg_stage_due_at) : Number.NaN;
  const startedAt = ticket.reopened_at ?? ticket.created_at;
  const group = ticket.priority === "high" || ticket.priority === "urgent" ? "high" : "standard";
  const policy = policies.find((item) => item.priority_group === group);
  if (!ticket.first_response_at && startedAt && policy) {
    return addBusinessDays(Date.parse(startedAt), policy.first_response_business_days, policies[0]?.holiday_dates ?? []);
  }
  if (ticket.due_date) return Date.parse(ticket.due_date);
  if (!startedAt || !policy) return Number.NaN;
  return addBusinessDays(Date.parse(startedAt), policy.resolution_business_days, policies[0]?.holiday_dates ?? []);
}

export function calculateDashboardInsights(input: {
  tickets: Ticket[];
  agents: DashboardAgent[];
  assets: Asset[];
  policies: TicketSlaPolicy[];
  maxOpenTickets: number;
  repeatThreshold: number;
  periodDays?: number;
  now?: number;
}) {
  const now = input.now ?? Date.now();
  const activeStatuses = new Set(["open", "under_review", "assigned", "in_progress", "waiting_for_info"]);
  const openTickets = input.tickets.filter((ticket) => activeStatuses.has(ticket.status));
  const agents = input.agents.map((agent) => ({
    ...agent,
    status: ((agent.status === "available" || agent.status === "busy")
      && (!agent.lastSeenAt || !Number.isFinite(Date.parse(agent.lastSeenAt)) || Date.parse(agent.lastSeenAt) < now - 3 * 60_000)
      ? "offline"
      : agent.status) as AgentAvailabilityStatus
  }));
  const attentionTickets: AttentionTicket[] = openTickets.map((ticket) => {
    const deadlineAt = getAttentionDeadline(ticket, input.policies);
    const isOverdue = ticket.overdue_flag === true
      || getTicketSlaIndicators(ticket, input.policies, now).some((item) => item.state === "breached")
      || getCcgDeadlineIndicators(ticket, now).some((item) => item.state === "breached");
    return { ...ticket, isOverdue, deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : null };
  });
  const overdueCount = attentionTickets.filter((ticket) => ticket.isOverdue).length;
  const unassignedCount = openTickets.filter((ticket) => !ticket.assigned_to).length;
  const alert = getDashboardAlert({
    overdue: overdueCount,
    unassigned: unassignedCount,
    availableAgents: agents.filter((agent) => agent.status === "available").length,
    openTickets: openTickets.length
  });
  const workload: DashboardWorkload[] = agents.map((agent) => {
    const assigned = openTickets.filter((ticket) => ticket.assigned_to === agent.id);
    const oldestStart = assigned.reduce<number | null>((oldest, ticket) => {
      const timestamp = Date.parse(ticket.reopened_at ?? ticket.created_at ?? "");
      return Number.isFinite(timestamp) ? Math.min(oldest ?? Number.POSITIVE_INFINITY, timestamp) : oldest;
    }, null);
    return {
      ...agent,
      openTickets: assigned.length,
      oldestOpenAgeMs: oldestStart === null ? null : Math.max(0, now - oldestStart),
      atCapacity: assigned.length >= input.maxOpenTickets
    };
  });
  const days = input.periodDays ?? 30;
  const periodTickets = input.tickets.filter((ticket) => {
    const created = Date.parse(ticket.created_at ?? "");
    return Number.isFinite(created) && created >= now - days * 86_400_000;
  });
  return {
    alert,
    attention: rankAttentionTickets(attentionTickets, 5),
    workload,
    recurringIssues: groupRecurringIssues(periodTickets, input.assets, input.repeatThreshold).slice(0, 5),
    problemAssets: rankProblemAssets(periodTickets, input.assets, now, 5, input.repeatThreshold),
    openCount: openTickets.length,
    overdueCount,
    unassignedCount,
    periodDays: days,
    updatedAt: new Date(now).toISOString()
  };
}

"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Clock3, Wrench } from "lucide-react";
import { assignAttentionTicket, claimTeamTicket, setAgentAvailability, setAgentAvailabilityForAdmin } from "@/lib/actions";
import { calculateDashboardInsights, getDashboardAlert, groupRecurringIssues, rankAttentionTickets, rankProblemAssets, type AttentionTicket } from "@/lib/dashboard-insights";
import { PriorityBadge } from "@/components/ui/badge";
import type { AgentAvailabilityStatus, Asset, Ticket, TicketSlaPolicy } from "@/lib/types";
import { addBusinessDays, getCcgDeadlineIndicators, getTicketSlaIndicators } from "@/lib/utils";

type Agent = { id: string; name: string; status: AgentAvailabilityStatus; lastSeenAt: string | null; teamId: number | null };
type QueueFilter = { view?: string; category?: string; asset?: string; status?: string };

const activeStatuses = new Set(["open", "under_review", "assigned", "in_progress", "waiting_for_info"]);
const statusSegments = [
  { status: "open", label: "Open", color: "var(--color-dashboard-chart-blue)" },
  { status: "under_review", label: "Under review", color: "var(--color-dashboard-chart-violet)" },
  { status: "assigned", label: "Assigned", color: "var(--color-dashboard-chart-green)" },
  { status: "in_progress", label: "In progress", color: "var(--color-dashboard-chart-sky)" },
  { status: "waiting_for_info", label: "Waiting for requester", color: "var(--color-dashboard-chart-amber)" }
];

function deadlineFor(ticket: Ticket, policies: TicketSlaPolicy[]) {
  if (ticket.ccg_request_type) return ticket.ccg_stage_due_at ? Date.parse(ticket.ccg_stage_due_at) : Number.NaN;
  const started = ticket.reopened_at ?? ticket.created_at;
  const priorityGroup = ticket.priority === "high" || ticket.priority === "urgent" ? "high" : "standard";
  const policy = policies.find((item) => item.priority_group === priorityGroup);
  if (!ticket.first_response_at && started && policy) {
    return addBusinessDays(Date.parse(started), policy.first_response_business_days, policies[0]?.holiday_dates ?? []);
  }
  if (ticket.due_date) return Date.parse(ticket.due_date);
  if (!started || !policy) return Number.NaN;
  const days = policy.resolution_business_days;
  return addBusinessDays(Date.parse(started), days, policies[0]?.holiday_dates ?? []);
}

function formatAge(milliseconds: number) {
  const minutes = Math.max(0, Math.floor(milliseconds / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function TicketStatusDonut({
  tickets,
  onSelect
}: {
  tickets: Ticket[];
  onSelect: (status: string) => void;
}) {
  const total = tickets.length;
  const circumference = 2 * Math.PI * 46;
  const countsByStatus = new Map(statusSegments.map((segment) => [
    segment.status,
    tickets.filter((ticket) => ticket.status === segment.status).length
  ]));
  const segments = statusSegments.map((segment, index) => {
    const count = countsByStatus.get(segment.status) ?? 0;
    const length = total ? (count / total) * circumference : 0;
    const start = total ? statusSegments.slice(0, index).reduce(
      (sum, previous) => sum + ((countsByStatus.get(previous.status) ?? 0) / total) * circumference,
      0
    ) : 0;
    return { ...segment, count, length, start };
  });

  return <section className="dashboard-card rounded-xl p-4" aria-label="Open tickets by status">
    <h2 className="text-sm font-bold text-navy">Open tickets by status</h2>
    <p className="mt-1 text-xs text-slate-600">Select a status to filter the queue.</p>
    <div className="mt-3 flex flex-wrap items-center justify-center gap-5 sm:justify-start">
      <svg viewBox="0 0 120 120" role="group" aria-label={`Donut chart showing ${total} open tickets by status`} className="h-32 w-32 shrink-0">
        <circle cx="60" cy="60" r="46" fill="none" stroke="var(--color-dashboard-chart-empty)" strokeWidth="15" />
        {segments.map((segment) => segment.count > 0 && <circle
          key={segment.status}
          cx="60"
          cy="60"
          r="46"
          fill="none"
          stroke={segment.color}
          strokeWidth="15"
          strokeDasharray={`${segment.length} ${circumference - segment.length}`}
          strokeDashoffset={-segment.start}
          transform="rotate(-90 60 60)"
          role="button"
          tabIndex={0}
          aria-label={`Filter queue to ${segment.label}: ${segment.count} ticket${segment.count === 1 ? "" : "s"}`}
          className="cursor-pointer outline-none focus-visible:stroke-[19px]"
          onClick={() => onSelect(segment.status)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelect(segment.status);
            }
          }}
        />)}
        <text x="60" y="58" textAnchor="middle" className="fill-navy text-xl font-bold">{total}</text>
        <text x="60" y="73" textAnchor="middle" className="fill-slate-500 text-[8px]">open tickets</text>
      </svg>
      <ul className="grid min-w-44 flex-1 gap-1.5">
        {segments.map((segment) => <li key={segment.status}>
          <button type="button" onClick={() => onSelect(segment.status)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-slate-50 focus-ring">
            <i aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: segment.color }} />
            <span className="flex-1 text-slate-600">{segment.label}</span>
            <span className="tabular-nums font-semibold text-navy">{segment.count}</span>
            <span className="w-9 text-right tabular-nums text-slate-500">{total ? `${Math.round(segment.count / total * 100)}%` : "0%"}</span>
          </button>
        </li>)}
      </ul>
    </div>
  </section>;
}

function workloadPieSlice(open: number, capacity: number, radius = 27) {
  const share = capacity > 0 ? Math.max(0, Math.min(1, open / capacity)) : 0;
  if (share <= 0 || share >= 1) return null;
  const end = -Math.PI / 2 + share * Math.PI * 2;
  const x = 28 + radius * Math.cos(end);
  const y = 28 + radius * Math.sin(end);
  return `M 28 28 L 28 ${28 - radius} A ${radius} ${radius} 0 ${share > 0.5 ? 1 : 0} 1 ${x} ${y} Z`;
}

function formatCountdown(deadline: number, now: number) {
  if (!Number.isFinite(deadline)) return "No due date";
  const remaining = deadline - now;
  const hours = Math.floor(Math.abs(remaining) / 3_600_000);
  const minutes = Math.floor((Math.abs(remaining) % 3_600_000) / 60_000);
  return remaining <= 0 ? `overdue ${hours}h ${minutes}m` : `due in ${hours}h ${minutes}m`;
}

export function DashboardOperations({
  tickets,
  assets,
  agents,
  policies,
  currentUserId,
  isAdmin,
  maxOpenTickets,
  repeatThreshold,
  renderedAt,
  serviceTeamId,
  requesterDepartmentId,
  onQueueFilter
}: {
  tickets: Ticket[];
  assets: Asset[];
  agents: Agent[];
  policies: TicketSlaPolicy[];
  currentUserId: string;
  isAdmin: boolean;
  maxOpenTickets: number;
  repeatThreshold: number;
  renderedAt: number;
  serviceTeamId: number | null;
  requesterDepartmentId: number | "none" | null;
  onQueueFilter: (filter: QueueFilter) => void;
}) {
  const router = useRouter();
  const [now, setNow] = useState(renderedAt);
  const [periodDays, setPeriodDays] = useState(30);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const [remoteInsights, setRemoteInsights] = useState<ReturnType<typeof calculateDashboardInsights> | null>(null);
  const openTickets = useMemo(() => tickets.filter((ticket) => activeStatuses.has(ticket.status)), [tickets]);
  const liveAgents = agents.map((agent) => ({
    ...agent,
    status: (agent.status === "available" || agent.status === "busy")
      && (!agent.lastSeenAt || Date.parse(agent.lastSeenAt) < now - 3 * 60_000)
      ? "offline" as const
      : agent.status
  }));
  const ranked = useMemo(() => {
    const candidates: AttentionTicket[] = openTickets.map((ticket) => {
      const deadlineAt = deadlineFor(ticket, policies);
      const overdue = ticket.overdue_flag === true
        || getTicketSlaIndicators(ticket, policies, now).some((indicator) => indicator.state === "breached")
        || getCcgDeadlineIndicators(ticket, now).some((indicator) => indicator.state === "breached");
      return { ...ticket, isOverdue: overdue, deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : null };
    });
    return rankAttentionTickets(candidates, 5);
  }, [openTickets, policies, now]);
  const overdueCount = openTickets.filter((ticket) => ticket.overdue_flag || getTicketSlaIndicators(ticket, policies, now).some((item) => item.state === "breached") || getCcgDeadlineIndicators(ticket, now).some((item) => item.state === "breached")).length;
  const unassignedCount = openTickets.filter((ticket) => !ticket.assigned_to).length;
  const waitingOnRequesterCount = openTickets.filter((ticket) => ticket.status === "waiting_for_info").length;
  const resolvedThisWeekCount = tickets.filter((ticket) => ["resolved", "closed"].includes(ticket.status)
    && ticket.resolved_at && Date.parse(ticket.resolved_at) >= now - 7 * 86_400_000).length;
  const alert = getDashboardAlert({ overdue: overdueCount, unassigned: unassignedCount, availableAgents: liveAgents.filter((agent) => agent.status === "available").length, openTickets: openTickets.length });
  const cutoff = now - periodDays * 86_400_000;
  const periodTickets = tickets.filter((ticket) => Date.parse(ticket.created_at ?? "") >= cutoff);
  const repeatGroups = remoteInsights?.recurringIssues ?? groupRecurringIssues(periodTickets, assets, repeatThreshold).slice(0, 5);
  const problemAssets = remoteInsights?.problemAssets ?? rankProblemAssets(periodTickets, assets, now, 5, repeatThreshold);
  const displayedAlert = remoteInsights?.alert ?? alert;
  const displayedRanked = remoteInsights?.attention ?? ranked;
  const displayedOverdueCount = remoteInsights?.overdueCount ?? overdueCount;
  const displayedUnassignedCount = remoteInsights?.unassignedCount ?? unassignedCount;
  const displayedAgents = remoteInsights?.workload ?? liveAgents.map((agent) => {
    const assigned = openTickets.filter((ticket) => ticket.assigned_to === agent.id);
    const oldestStart = assigned.reduce<number | null>((oldest, ticket) => {
      const timestamp = Date.parse(ticket.reopened_at ?? ticket.created_at ?? "");
      return Number.isFinite(timestamp) ? Math.min(oldest ?? Number.POSITIVE_INFINITY, timestamp) : oldest;
    }, null);
    return { ...agent, openTickets: assigned.length, oldestOpenAgeMs: oldestStart === null ? null : Math.max(0, now - oldestStart), atCapacity: assigned.length >= maxOpenTickets };
  });

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    const load = () => {
      const params = new URLSearchParams({ resource: "dashboard-insights", days: String(periodDays) });
      if (isAdmin && serviceTeamId) params.set("team", String(serviceTeamId));
      if (requesterDepartmentId !== null) params.set("requester_department_id", String(requesterDepartmentId));
      void fetch(`/api?${params}`, { cache: "no-store" })
        .then((response) => response.json())
        .then((payload: ReturnType<typeof calculateDashboardInsights> & { error?: string }) => {
          if (active && !payload.error && Array.isArray(payload.attention) && Array.isArray(payload.workload)) setRemoteInsights(payload);
        })
        .catch(() => undefined);
    };
    load();
    const interval = window.setInterval(load, 45_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [periodDays, isAdmin, serviceTeamId, requesterDepartmentId]);

  function runAction(action: (formData: FormData) => Promise<{ error?: string; success?: string }>, values: Record<string, string>) {
    const form = new FormData();
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    startTransition(async () => {
      const result = await action(form);
      setMessage(result.error ?? result.success ?? "Updated.");
      if (result.success) router.refresh();
    });
  }

  function updateStatus(agent: Agent, presence: "online" | "offline") {
    const status: AgentAvailabilityStatus = presence === "online" ? "available" : "offline";
    if (isAdmin && agent.id !== currentUserId) {
      runAction(setAgentAvailabilityForAdmin, { agent_id: agent.id, status });
    } else {
      runAction(setAgentAvailability, { status });
    }
  }

  return <>
    {displayedAlert && <button type="button" onClick={() => {
      onQueueFilter({ view: displayedAlert.view });
      document.getElementById("ticket-queue-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }} className={`flex w-full cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm font-semibold transition hover:shadow-sm focus-ring ${displayedAlert.kind === "overdue" ? "border-rose-200 bg-rose-50 text-rose-900" : displayedAlert.kind === "no-agents" ? "border-amber-200 bg-amber-50 text-amber-950" : "border-slate-200 bg-white text-navy"}`}>
      <span className="dashboard-card-icon h-9 w-9 shrink-0"><AlertTriangle aria-hidden="true" className="h-4 w-4" /></span><span>{displayedAlert.message}</span><span className="ml-auto whitespace-nowrap text-xs underline">View queue</span>
    </button>}

    <section aria-label="Ticket summary" className="grid gap-3 lg:grid-cols-5">
      <div className="lg:col-span-2"><TicketStatusDonut tickets={openTickets} onSelect={(status) => onQueueFilter({ status })} /></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:col-span-3">
        <button type="button" onClick={() => onQueueFilter({ view: "unassigned" })} className="dashboard-card dashboard-card-interactive rounded-xl p-4 text-left focus-ring"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Unassigned</span><span className="mt-1 block text-2xl font-bold tabular-nums text-navy">{displayedUnassignedCount}</span><span className="mt-1 block text-xs text-slate-600">Waiting for an owner</span></button>
        <button type="button" onClick={() => onQueueFilter({ view: "overdue" })} className="dashboard-card dashboard-card-interactive rounded-xl p-4 text-left focus-ring"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Overdue</span><span className="mt-1 block text-2xl font-bold tabular-nums text-rose-700">{displayedOverdueCount}</span><span className="mt-1 block text-xs text-slate-600">Past the response or stage deadline</span></button>
        <button type="button" onClick={() => onQueueFilter({ view: "awaiting-user" })} className="dashboard-card dashboard-card-interactive rounded-xl p-4 text-left focus-ring"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Waiting for requester</span><span className="mt-1 block text-2xl font-bold tabular-nums text-navy">{waitingOnRequesterCount}</span><span className="mt-1 block text-xs text-slate-600">Need information to proceed</span></button>
        <button type="button" onClick={() => onQueueFilter({ view: "resolved-week" })} className="dashboard-card dashboard-card-interactive rounded-xl p-4 text-left focus-ring"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Resolved this week</span><span className="mt-1 block text-2xl font-bold tabular-nums text-navy">{resolvedThisWeekCount}</span><span className="mt-1 block text-xs text-slate-600">Recently completed work</span></button>
      </div>
    </section>

    <section aria-label="Agent workload" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold text-navy">Agent workload</h2><p className="text-sm text-slate-600">{displayedAgents.filter((agent) => agent.status === "available" || agent.status === "busy").length} online · {displayedAgents.filter((agent) => agent.status === "offline" || agent.status === "on_leave").length} offline</p></div>
      {displayedAgents.length === 0 ? <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">No active agents are assigned to this team.</p> : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{displayedAgents.map((agent) => {
        const atLimit = agent.atCapacity;
        const canChange = isAdmin && agent.id !== currentUserId;
        const isOnline = agent.status === "available" || agent.status === "busy";
        const presence = isOnline ? "online" : "offline";
        const dot = isOnline ? "bg-emerald-500" : "bg-slate-400";
        const workloadSlice = workloadPieSlice(agent.openTickets, maxOpenTickets);
        return <article key={agent.id} className="dashboard-card rounded-xl p-4">
          <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate text-sm font-semibold text-navy">{agent.name}</h3><p className="mt-1 inline-flex items-center gap-1.5 text-xs text-slate-700"><span className={`h-2 w-2 rounded-full ${dot}`} />{isOnline ? "Online" : "Offline"}</p></div>
            {canChange && <select aria-label={`Set ${agent.name} online status`} disabled={pending} value={presence} onChange={(event) => updateStatus(agent, event.target.value as "online" | "offline")} className="min-h-8 max-w-32 rounded-lg border border-slate-300 bg-white px-2 text-xs"><option value="online">Online</option><option value="offline">Offline</option></select>}
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className="text-xs"><p className="font-medium text-slate-700">{agent.openTickets} / {maxOpenTickets} open tickets</p><p className={`mt-1 ${atLimit ? "font-semibold text-amber-800" : "text-slate-600"}`}>{agent.oldestOpenAgeMs === null ? "No open tickets" : `Oldest ${formatAge(agent.oldestOpenAgeMs)}`}</p><p className="mt-1 text-[11px] text-slate-500">Filled vs. available capacity</p></div>
            <svg viewBox="0 0 56 56" role="img" aria-label={`${agent.name} has ${agent.openTickets} of ${maxOpenTickets} ticket slots in use`} className="h-12 w-12 shrink-0">
              <title>{`${agent.openTickets} open of ${maxOpenTickets} ticket slots`}</title>
              <circle cx="28" cy="28" r="27" fill="var(--color-dashboard-chart-workload)" />
              {agent.openTickets >= maxOpenTickets
                ? <circle cx="28" cy="28" r="27" fill="var(--color-dashboard-chart-capacity)" />
                : workloadSlice && <path d={workloadSlice} fill="var(--color-dashboard-chart-blue)" />}
            </svg>
          </div>
        </article>;
      })}</div>}
    </section>

    <section aria-labelledby="attention-title" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5"><div><h2 id="attention-title" className="text-lg font-bold text-navy">Needs attention now</h2><p className="mt-0.5 text-xs text-slate-600">Highest-risk open tickets, refreshed with the dashboard.</p></div><button type="button" onClick={() => onQueueFilter({ view: displayedOverdueCount ? "overdue" : displayedUnassignedCount ? "unassigned" : "all" })} className="inline-flex items-center gap-1 text-sm font-semibold text-accent">View all <ArrowRight className="h-4 w-4" /></button></div>
      {displayedRanked.length === 0 ? <p className="px-5 py-6 text-sm text-slate-600">No tickets need immediate attention.</p> : <ul className="divide-y divide-slate-100">{displayedRanked.map((ticket) => <li key={String(ticket.id)} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1"><Link href={`/tickets/${ticket.id}`} className="font-semibold text-navy hover:text-accent">{ticket.ticket_no ?? `Ticket ${ticket.id}`} · {ticket.title}</Link>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <PriorityBadge value={ticket.priority} />
            <span className="rounded-md bg-slate-100 px-2 py-1 capitalize text-slate-700">{ticket.status.replaceAll("_", " ")}</span>
            {ticket.service_category && <span className="capitalize">{ticket.service_category.replaceAll("_", " ")}</span>}
            <span>{ticket.assigned_to ? `Owner: ${ticket.assignee?.full_name ?? "Assigned"}` : "Unassigned"}</span>
            {ticket.requester?.full_name && <span>Requester: {ticket.requester.full_name}</span>}
            {ticket.ccg_request_types?.length ? <span className="font-medium text-emerald-800">CCG: {ticket.ccg_request_types.map((type) => ({ unit_rate: "Unit rate", vendor_list: "Vendor list", tor_contracts: "TOR / contracts" })[type] ?? type).join(", ")}</span> : ticket.ccg_request_type && <span className="font-medium text-emerald-800">CCG: {({ unit_rate: "Unit rate", vendor_list: "Vendor list", tor_contracts: "TOR / contracts" } as Record<string, string>)[ticket.ccg_request_type] ?? ticket.ccg_request_type}</span>}
            <span className={`inline-flex items-center gap-1 font-semibold ${ticket.isOverdue ? "text-rose-700" : "text-slate-700"}`}><Clock3 className="h-3.5 w-3.5" />{formatCountdown(ticket.deadlineAt ?? Number.NaN, now)}</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">Opened {ticket.created_at ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "Asia/Manila" }).format(new Date(ticket.created_at)) : "date unknown"}{ticket.ccg_followup_type && <span> · Follow-up: {ticket.ccg_followup_type.replaceAll("_", " ")} ({ticket.ccg_followup_status ?? "pending"})</span>}{ticket.ccg_stage_due_at && <span> · CCG stage deadline {new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "Asia/Manila" }).format(new Date(ticket.ccg_stage_due_at))}</span>}</p>
        </div>
        {!isAdmin && <button type="button" disabled={pending || ticket.assigned_to === currentUserId} onClick={() => runAction(claimTeamTicket, { ticket_id: String(ticket.id) })} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-navy disabled:opacity-50">Take</button>}
        {isAdmin && <div className="flex items-center gap-2"><select aria-label={`Assign ${ticket.ticket_no ?? "ticket"} to an available provider`} disabled={pending} value={assignments[String(ticket.id)] ?? ""} onChange={(event) => setAssignments((current) => ({ ...current, [String(ticket.id)]: event.target.value }))} className="min-h-9 max-w-48 rounded-lg border border-slate-300 bg-white px-2 text-xs"><option value="">Select available agent</option>{displayedAgents.filter((agent) => agent.status === "available" && agent.teamId === ticket.service_team_id).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select><button type="button" disabled={pending || !assignments[String(ticket.id)]} onClick={() => runAction(assignAttentionTicket, { ticket_id: String(ticket.id), agent_id: assignments[String(ticket.id)] ?? "" })} className="min-h-9 rounded-lg bg-navy px-3 text-xs font-semibold text-white disabled:opacity-50">Assign</button></div>}
      </li>)}</ul>}
      {message && <p role="status" className="border-t border-slate-100 px-4 py-2 text-sm text-slate-700">{message}</p>}
    </section>

    <section className="grid gap-4 xl:grid-cols-2">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-bold text-navy">Recurring issues</h2><p className="text-xs text-slate-600">Grouped by category and asset for the selected period.</p></div><select aria-label="Recurring issue period" value={periodDays} onChange={(event) => setPeriodDays(Number(event.target.value))} className="min-h-9 rounded-lg border border-slate-300 px-2 text-xs"><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>12 months</option></select></div>
        {repeatGroups.length === 0 ? <p className="mt-4 text-sm text-slate-600">No repeated issues in this period.</p> : <ul className="mt-3 divide-y divide-slate-100">{repeatGroups.map((group) => <li key={group.key} className="flex items-center justify-between gap-3 py-2.5"><button type="button" onClick={() => onQueueFilter(group.kind === "asset" ? { asset: group.key.slice("asset:".length) } : { category: group.key.slice("category:".length) })} className="min-w-0 text-left"><span className="block truncate text-sm font-semibold capitalize text-navy">{group.label}</span><span className="text-xs text-slate-600">{group.ticketCount} tickets · {group.repeatCount} repeat matches</span></button>{isAdmin && group.needsPermanentFix && <span className="shrink-0 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-800">Needs permanent fix</span>}</li>)}</ul>}
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"><div className="flex items-center gap-2"><Wrench aria-hidden="true" className="h-4 w-4 text-accent" /><div><h2 className="text-lg font-bold text-navy">Problem assets</h2><p className="text-xs text-slate-600">Assets flagged as recurring problems in this period.</p></div></div>
        {problemAssets.length === 0 ? <p className="mt-4 text-sm text-slate-600">No recurring asset problems in this period.</p> : <ul className="mt-3 divide-y divide-slate-100">{problemAssets.map(({ asset, ticketCount, ageDays }) => <li key={asset.id} className="flex items-center justify-between gap-3 py-2.5"><button type="button" onClick={() => onQueueFilter({ asset: String(asset.id) })} className="text-left"><span className="block text-sm font-semibold text-navy">{asset.property_number} · {asset.name}</span><span className="block text-xs text-slate-600">{asset.department?.name ?? "Department not set"} · {asset.cubicle_or_location || "Location not recorded"}</span><span className="text-xs text-slate-600">Purchased {ageDays === null ? "date unknown" : `${ageDays} days ago`}</span></button><span className="shrink-0 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">{ticketCount} flagged tickets</span></li>)}</ul>}
      </div>
    </section>
    <span className="sr-only">{pending ? "Updating dashboard" : "Dashboard ready"}</span>
  </>;
}

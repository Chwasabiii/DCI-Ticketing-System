"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Building2,
  Calculator,
  CheckCircle2,
  Clock3,
  FileEdit,
  Hourglass,
  Plus,
  RefreshCw,
  TriangleAlert,
  Users,
  Ticket as TicketIcon
} from "lucide-react";
import { Laptop, Monitor } from "lucide-react";
import { updateTicketStatus } from "@/lib/actions";
import type { RequesterTicketFilter } from "@/lib/requester-dashboard";
import { DashboardRoleHeader } from "@/components/dashboard/dashboard-role-header";
import {
  filterRequesterTickets,
  formatElapsedSince,
  formatRequesterOverdueBadgeLabel,
  getRequesterRecentStatusPresentation,
  getRequesterTicketCounts,
  sortRequesterTicketsByUpdated
} from "@/lib/requester-dashboard";
import type { Asset, RequesterDepartment, Ticket, TicketSlaPolicy } from "@/lib/types";
import { readTicketDrafts, type TicketDraft } from "@/lib/ticket-drafts";
import { formatDateTime, formatRelativeTime, getTicketResolutionDueLabel } from "@/lib/utils";

const activeStatuses = new Set(["open", "under_review", "assigned", "in_progress", "waiting_for_info"]);
const departmentRequiredMessage = "Set your requester department in Settings before creating a request.";

type AvailabilityState =
  | { status: "checking" }
  | { status: "unavailable" }
  | { status: "available"; count: number };

function StatCard({
  label,
  value,
  icon: Icon,
  href,
  onClick,
  active = false,
  detail,
  tooltip
}: {
  label: string;
  value: number | string;
  icon: typeof TicketIcon;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  detail?: string;
  tooltip?: string;
}) {
  const content = (
    <>
      <span className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-slate-600">{label}</span>
        <span className="dashboard-card-icon h-10 w-10"><Icon className="h-5 w-5" /></span>
      </span>
      <span className="mt-3 block text-3xl font-bold tracking-tight text-navy">{value}</span>
      {detail && <span className="mt-1 block text-sm leading-5 text-slate-600">{detail}</span>}
    </>
  );
  const className = `dashboard-card ${onClick || href ? "dashboard-card-interactive" : ""} flex min-h-32 flex-col rounded-2xl p-4 text-left sm:p-5 ${active ? "dashboard-card-active" : ""}`;
  return onClick
    ? <button type="button" aria-pressed={active} onClick={onClick} title={tooltip} className={`${className} transition hover:-translate-y-0.5 hover:shadow-soft focus-ring`}>{content}</button>
    : href
      ? <Link href={href} title={tooltip} className={`${className} transition hover:-translate-y-0.5 hover:shadow-soft focus-ring`}>{content}</Link>
      : <div title={tooltip} className={className}>{content}</div>;
}

export function EndUserDashboard({
  name,
  department,
  assets = [],
  tickets = [],
  slaPolicies = [],
  loadError = null,
  renderedAt
}: {
  name: string | null;
  department?: Pick<RequesterDepartment, "id" | "name" | "code" | "is_active"> | null;
  assets?: Asset[];
  tickets?: Ticket[];
  slaPolicies?: TicketSlaPolicy[];
  loadError?: string | null;
  renderedAt: number;
}) {
  const [drafts, setDrafts] = useState<TicketDraft[]>([]);
  const [draftsLoaded, setDraftsLoaded] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [availability, setAvailability] = useState<AvailabilityState>({ status: "checking" });
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [ticketFilter, setTicketFilter] = useState<RequesterTicketFilter>("all");
  const [now, setNow] = useState(renderedAt);
  const [showAllAssets, setShowAllAssets] = useState(false);
  const [reviewTicketId, setReviewTicketId] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [ticketActionPending, setTicketActionPending] = useState(false);
  const [ticketActionMessage, setTicketActionMessage] = useState<string | null>(null);
  const [ticketActionError, setTicketActionError] = useState<string | null>(null);

  useEffect(() => {
    const refreshTime = () => setNow(Date.now());
    refreshTime();
    const interval = window.setInterval(refreshTime, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  // Drafts live in localStorage, so hydrate them only in the browser and refresh on cross-tab edits.
  useEffect(() => {
    const refreshDrafts = () => {
      setDrafts(readTicketDrafts());
      setDraftsLoaded(true);
    };
    refreshDrafts();
    window.addEventListener("storage", refreshDrafts);
    return () => window.removeEventListener("storage", refreshDrafts);
  }, []);

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;
    const refreshOnlineCount = async () => {
      controller?.abort();
      const requestController = new AbortController();
      controller = requestController;
      const timeoutId = window.setTimeout(() => requestController.abort(), 5000);
      try {
        const response = await fetch("/api?resource=online-provider-count", { cache: "no-store", signal: requestController.signal });
        if (!response.ok) throw new Error("Could not check provider availability.");
        const payload = await response.json() as { count?: unknown };
        if (typeof payload.count !== "number" || !Number.isInteger(payload.count) || payload.count < 0) {
          throw new Error("The provider availability response was invalid.");
        }
        if (active) setAvailability({ status: "available", count: payload.count });
      } catch {
        if (active) setAvailability({ status: "unavailable" });
      } finally {
        window.clearTimeout(timeoutId);
      }
    };
    void refreshOnlineCount();
    const interval = window.setInterval(() => void refreshOnlineCount(), 45_000);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(interval);
    };
  }, [availabilityRetry]);

  const counts = getRequesterTicketCounts(tickets);
  const pendingTickets = tickets.filter((ticket) => activeStatuses.has(ticket.status));
  const needsReply = tickets.filter((ticket) => ticket.status === "waiting_for_info");
  const needsResolutionReview = tickets.filter((ticket) => ticket.status === "resolved")
    .sort((left, right) => Date.parse(left.resolved_at ?? left.updated_at ?? "") - Date.parse(right.resolved_at ?? right.updated_at ?? ""));
  const attentionTickets = [...needsResolutionReview, ...needsReply].slice(0, 6);
  const visibleTickets = filterRequesterTickets(tickets, ticketFilter);
  const recentTickets = sortRequesterTicketsByUpdated(visibleTickets).slice(0, 5);
  const workstationAssets = showAllAssets ? assets : assets.slice(0, 3);
  const responseTargets = {
    high: slaPolicies.find((policy) => policy.priority_group === "high")?.first_response_business_days,
    standard: slaPolicies.find((policy) => policy.priority_group === "standard")?.first_response_business_days
  };
  const responseTargetLabel = `First response target: high priority ${responseTargets.high ?? "—"} business days; standard priority ${responseTargets.standard ?? "—"} business days.`;
  const firstName = name?.trim().split(/\s+/)[0];
  const capitalizedFirstName = firstName ? `${firstName[0].toLocaleUpperCase()}${firstName.slice(1)}` : null;
  const departmentUnavailable = !department?.id || department.is_active === false;
  const statusLabel = availability.status === "checking"
    ? "Checking availability"
    : availability.status === "unavailable"
      ? "Status unavailable"
      : availability.count > 0
        ? "Agents available"
        : "No providers online";

  async function updateRequesterTicket(ticketId: string | number, status: "closed" | "open", reason?: string) {
    setTicketActionPending(true);
    setTicketActionError(null);
    setTicketActionMessage(null);
    const formData = new FormData();
    formData.set("ticket_id", String(ticketId));
    formData.set("status", status);
    if (reason) formData.set("reopen_reason", reason);
    const result = await updateTicketStatus(formData);
    setTicketActionPending(false);
    if ("error" in result) {
      setTicketActionError(result.error ?? "The ticket could not be updated.");
      return;
    }
    setReviewTicketId(null);
    setReopenReason("");
    setTicketActionMessage(status === "closed" ? "Resolution confirmed." : "Ticket reopened. The service provider has been notified.");
    window.location.reload();
  }

  return (
    <div data-role="requester" className="mx-auto w-full max-w-[1600px] space-y-6">
      <DashboardRoleHeader
        role="requester"
        roleLabel="REQUESTER"
        title={`Welcome back${capitalizedFirstName ? `, ${capitalizedFirstName}` : ""}`}
        subtitle={loadError
          ? "Your request summary could not be loaded."
          : `You have ${pendingTickets.length} pending ${pendingTickets.length === 1 ? "request" : "requests"}${draftsLoaded ? ` and ${drafts.length} saved ${drafts.length === 1 ? "draft" : "drafts"}` : ""}.`}
        action={departmentUnavailable
          ? <button type="button" disabled title={departmentRequiredMessage} aria-describedby="requester-department-warning" className="role-header-action inline-flex min-h-11 cursor-not-allowed items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold opacity-60 shadow-sm">
            <Plus className="h-4 w-4" /> Create a request
          </button>
          : <Link href="/tickets/new" className="role-header-action focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold shadow-sm transition">
            <Plus className="h-4 w-4" /> Create a request
          </Link>}
        compact
        hideRoleBadge
        normalCaseTitle
      />

      <div className="space-y-6">
      <section aria-labelledby="workstation-title" className="dashboard-card rounded-2xl p-3 sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <h2 id="workstation-title" className="text-sm font-bold text-navy">My workstation</h2>
          <span className="inline-flex items-center gap-2 text-sm text-slate-700">
            <Building2 className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
            <span>Department: <strong className="font-semibold text-slate-900">{department?.name ?? "Not set"}</strong></span>
          </span>
          <span className="inline-flex items-center gap-2 text-sm text-slate-700">
            <Laptop className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
            <span>Hardware: <strong className="font-semibold text-slate-900">{assets.length ? `${assets.length} assigned` : "No hardware assigned"}</strong></span>
          </span>
        </div>
        {assets.length > 0 && <>
          <ul id="assigned-workstation-assets" className="mt-3 flex flex-wrap gap-2">
            {workstationAssets.map((asset) => {
              const model = [asset.brand, asset.model].filter(Boolean).join(" ");
              const displayName = model || asset.name;
              return <li key={asset.id} title={`${displayName} · Asset tag ${asset.property_number}`} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                <span className="max-w-[14rem] truncate text-[13px] font-semibold text-slate-800">{displayName}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono text-[13px] text-slate-700">{asset.property_number}</span>
              </li>;
            })}
          </ul>
          {assets.length > 3 && <button
            type="button"
            aria-expanded={showAllAssets}
            aria-controls="assigned-workstation-assets"
            onClick={() => setShowAllAssets((expanded) => !expanded)}
            className="focus-ring mt-2 inline-flex min-h-9 items-center rounded-lg px-2 text-sm font-semibold text-accent hover:bg-slate-50"
          >
            {showAllAssets ? "Show fewer" : `+${assets.length - 3} more`}
          </button>}
        </>}
        {departmentUnavailable && <div role="alert" className="mt-4 flex flex-col gap-3 rounded-xl border-2 border-amber-500 bg-amber-100 px-4 py-4 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" aria-hidden="true" />
            <div>
              <h3 className="font-bold">{department?.id ? "Department unavailable" : "Department required"}</h3>
              <p id="requester-department-warning" className="mt-1 text-sm leading-5 text-amber-950">
                A requester department is required to submit tickets. Set yours in Settings; if it is not listed, contact an administrator.
              </p>
            </div>
          </div>
          <Link href="/settings#requester-profile-title" className="focus-ring inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg border border-amber-800 bg-white px-3 text-sm font-bold text-amber-950 hover:bg-amber-50">
            Set department
          </Link>
        </div>}
      </section>

      {loadError && (
        <section role="alert" className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-900 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium">We couldn’t load your requests.</p>
            <p className="mt-1 text-xs">{loadError}</p>
          </div>
          <button type="button" onClick={() => { setIsRefreshing(true); window.location.reload(); }} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-rose-300 bg-white px-3 text-sm font-semibold hover:bg-rose-100">
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} /> Try again
          </button>
        </section>
      )}

      {!loadError && <section aria-label="Your request summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="All requests" value={counts.all} icon={TicketIcon} onClick={() => setTicketFilter("all")} active={ticketFilter === "all"} />
        <StatCard label="In progress" value={counts.inProgress} icon={Clock3} detail="Waiting on the support team" onClick={() => setTicketFilter("in-progress")} active={ticketFilter === "in-progress"} />
        <StatCard label="Awaiting your confirmation" value={counts.awaitingConfirmation} icon={Hourglass} onClick={() => setTicketFilter("awaiting-confirmation")} active={ticketFilter === "awaiting-confirmation"} />
        <StatCard label="Completed" value={counts.completed} icon={CheckCircle2} onClick={() => setTicketFilter("completed")} active={ticketFilter === "completed"} />
        {counts.rejected > 0 && <StatCard label="Rejected" value={counts.rejected} icon={AlertCircle} onClick={() => setTicketFilter("rejected")} active={ticketFilter === "rejected"} />}
        <div title={responseTargetLabel} className="dashboard-card flex min-h-32 flex-col rounded-2xl p-4 sm:p-5">
          <span className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-slate-700">Support status</span>
            <span className="dashboard-card-icon h-10 w-10"><Users className="h-5 w-5" /></span>
          </span>
          <span className="mt-3 flex items-center gap-2">
            <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${availability.status === "available" && availability.count > 0 ? "bg-emerald-600" : "bg-slate-400"}`} />
            <span className="text-sm font-semibold text-navy">{statusLabel}</span>
          </span>
          {availability.status === "checking" && <span className="mt-1 block text-sm leading-5 text-slate-700">Checking current availability.</span>}
          {availability.status === "available" && <span className="mt-1 block text-sm leading-5 text-slate-700">{availability.count > 0 ? `${availability.count} currently online.` : "Your request will be picked up when a provider is available."}</span>}
          {availability.status === "unavailable" && <div className="mt-1 flex items-center justify-between gap-2">
            <span className="text-sm leading-5 text-slate-700">Could not check provider availability.</span>
            <button type="button" onClick={() => { setAvailability({ status: "checking" }); setAvailabilityRetry((retry) => retry + 1); }} className="focus-ring inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-accent hover:bg-dci-cream" aria-label="Retry checking support availability">
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
          </div>}
        </div>
      </section>}

      <section aria-labelledby="recent-requests-title" className="dashboard-card overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.13em] text-accent">Your activity</p>
            <h2 id="recent-requests-title" className="mt-1 text-lg font-bold text-navy">Recent requests</h2>
          </div>
          <div className="flex items-center gap-2">
            {ticketFilter !== "all" && <><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold capitalize text-slate-800">Filter: {ticketFilter.replaceAll("-", " ")}</span><button type="button" onClick={() => setTicketFilter("all")} className="min-h-9 rounded-lg px-2 text-sm font-semibold text-slate-700 underline">Clear filters</button></>}
            <Link href="/tickets" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-accent hover:bg-slate-50">View all <ArrowRight className="h-4 w-4" /></Link>
          </div>
        </div>
        {loadError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 px-5 py-8 text-center">
            <p className="text-sm text-slate-700">Recent requests could not be loaded.</p>
            <button type="button" onClick={() => { setIsRefreshing(true); window.location.reload(); }} className="focus-ring inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50">
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} /> Try again
            </button>
          </div>
        ) : recentTickets.length ? (
          <ul className="divide-y divide-slate-100">
            {recentTickets.map((ticket) => {
              const deadline = activeStatuses.has(ticket.status) ? getTicketResolutionDueLabel(ticket, slaPolicies, now) : null;
              const overdueLabel = deadline?.startsWith("Overdue") ? deadline : null;
              const showNonOverdueDeadline = deadline && !overdueLabel && deadline !== "SLA target not set" && deadline !== "CCG service deadline";
              const status = getRequesterRecentStatusPresentation(ticket.status);
              const updatedAt = ticket.updated_at ?? ticket.created_at;
              const fullUpdatedAt = formatDateTime(updatedAt);
              const relativeUpdatedAt = formatRelativeTime(updatedAt, now);
              return (
                <li key={ticket.id}>
                  <Link href={`/tickets/${ticket.id}`} className="block p-4 transition hover:bg-slate-50/80 focus-ring sm:px-5">
                    <span className="flex flex-wrap items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-navy">{ticket.title}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-slate-600">
                          <span className="font-mono">{ticket.ticket_no ?? `Ticket #${ticket.id}`}</span>
                          <span aria-hidden="true">·</span>
                          <time dateTime={updatedAt ?? undefined} title={fullUpdatedAt} aria-label={`Updated ${fullUpdatedAt}`}>
                            {relativeUpdatedAt === "Not set" ? "Updated time unavailable" : `Updated ${relativeUpdatedAt}`}
                          </time>
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${status.className}`}>
                          {status.label}
                        </span>
                        {overdueLabel && <span title={overdueLabel} aria-label={overdueLabel} className="inline-flex items-center gap-1 rounded-full bg-status-overdue-bg px-2.5 py-1 text-xs font-semibold text-status-overdue ring-1 ring-inset ring-status-overdue/20">
                          <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                          {formatRequesterOverdueBadgeLabel(overdueLabel)}
                        </span>}
                      </span>
                    </span>
                    {showNonOverdueDeadline && <span className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-slate-700"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />{deadline}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : ticketFilter !== "all" ? (
          <div className="px-5 py-10 text-center"><h3 className="font-bold text-navy">No requests match this filter</h3><button type="button" onClick={() => setTicketFilter("all")} className="mt-2 text-sm font-semibold text-accent underline">Clear filters</button></div>
        ) : (
          <div className="px-5 py-10 text-center">
            <span className="dashboard-card-icon mx-auto h-12 w-12 rounded-2xl"><TicketIcon className="h-5 w-5" /></span>
            <h3 className="mt-3 font-bold text-navy">No requests yet</h3>
            <p className="mt-1 text-sm text-slate-700">Your requests will appear here after you submit one.</p>
          </div>
        )}
      </section>

      {ticketActionMessage && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{ticketActionMessage}</p>}
      {ticketActionError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900">{ticketActionError}</p>}
      {attentionTickets.length > 0 && <section aria-labelledby="request-attention-title" className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="dashboard-card-icon h-10 w-10 shrink-0"><AlertCircle className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <h2 id="request-attention-title" className="font-bold text-navy">Needs your attention</h2>
              <p className="mt-1 text-sm text-slate-700">These requests are waiting for your reply or completion confirmation.</p>
              <ul className="mt-3 divide-y divide-amber-200/70">
                {attentionTickets.map((ticket) => (
                  <li key={ticket.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-navy">{ticket.title}</span>
                      <span className="mt-0.5 block text-sm text-slate-700">{ticket.ticket_no ?? `Ticket #${ticket.id}`} · {ticket.status === "resolved" ? `Resolved by ${ticket.assignee?.full_name ?? "your service provider"}, ${formatElapsedSince(ticket.resolved_at)}` : "Please reply to the support team"}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      {ticket.status === "resolved" && <>
                        <button type="button" disabled={ticketActionPending} onClick={() => void updateRequesterTicket(ticket.id, "closed")} className="min-h-10 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50">Confirm resolved</button>
                        <button type="button" disabled={ticketActionPending} onClick={() => { setReviewTicketId(String(ticket.id)); setReopenReason(""); setTicketActionError(null); }} className="min-h-10 rounded-lg border border-amber-300 bg-white px-3 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50">Reopen</button>
                      </>}
                      <Link href={`/tickets/${ticket.id}`} className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg bg-white px-3 text-xs font-bold text-accent ring-1 ring-amber-200 hover:bg-amber-100">
                        {ticket.status === "resolved" ? "Review request" : "Open and reply"} <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
      </section>}
      {reviewTicketId && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReviewTicketId(null); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="reopen-ticket-title" className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
          <h2 id="reopen-ticket-title" className="text-lg font-bold text-navy">Reopen this request?</h2>
          <p className="mt-1 text-sm text-slate-600">Tell the service provider what still needs attention.</p>
          <form className="mt-4 grid gap-3" onSubmit={(event) => { event.preventDefault(); const ticket = tickets.find((item) => String(item.id) === reviewTicketId); if (ticket) void updateRequesterTicket(ticket.id, "open", reopenReason.trim()); }}>
            <label className="grid gap-1 text-sm font-semibold text-slate-700">Reason <textarea autoFocus required minLength={5} maxLength={1000} value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} rows={3} className="rounded-lg border border-slate-300 p-3 text-sm font-normal focus-ring" placeholder="What still needs to be fixed?" /></label>
            {ticketActionError && <p role="alert" className="text-sm text-rose-800">{ticketActionError}</p>}
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setReviewTicketId(null)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold">Cancel</button><button type="submit" disabled={ticketActionPending || reopenReason.trim().length < 5} className="button-primary min-h-10 rounded-lg px-4 text-sm font-bold disabled:opacity-50">{ticketActionPending ? "Reopening…" : "Reopen request"}</button></div>
          </form>
        </section>
      </div>}

      <div className="grid items-stretch gap-5 lg:grid-cols-3">
        <section aria-labelledby="drafts-title" className="dashboard-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <span className="dashboard-card-icon h-10 w-10"><FileEdit className="h-5 w-5" /></span>
            <div><h2 id="drafts-title" className="font-bold text-navy">Saved drafts</h2><p className="text-sm text-slate-700">Saved on this device</p></div>
          </div>
          {!draftsLoaded ? <p role="status" className="mt-4 text-sm text-slate-700">Loading drafts…</p> : drafts.length ? (
            <ul className="mt-3 divide-y divide-slate-100">
              {drafts.slice(0, 3).map((draft) => (
                <li key={draft.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-navy">{draft.title.trim() || "Untitled request"}</span>
                    <span className="mt-0.5 block text-sm text-slate-700">{draft.teamSlug === "cost-control" ? "Cost Control Group" : "IT Support"} · Last edited {formatDateTime(draft.updatedAt)}</span>
                  </span>
                  <Link href={`/tickets/new?team=${encodeURIComponent(draft.teamSlug)}&draft=${encodeURIComponent(draft.id)}`} className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-slate-200 px-3 text-xs font-bold text-navy hover:border-accent hover:bg-slate-50">Continue</Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-4 flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-4">
              <span className="dashboard-card-icon h-9 w-9 shrink-0"><FileEdit className="h-4 w-4" /></span>
              <p className="text-sm leading-5 text-slate-700">No drafts yet. Drafts you save will appear here.</p>
            </div>
          )}
        </section>

        <section aria-label="Quick links" className="grid gap-3 sm:grid-cols-2 lg:col-span-2 lg:grid-cols-2">
          <Link href="/it-support" className="dashboard-card dashboard-card-interactive group flex min-h-28 items-center justify-between gap-3 rounded-2xl p-4">
            <span className="flex items-center gap-3"><span className="dashboard-card-icon h-10 w-10"><Monitor className="h-5 w-5" /></span><span><span className="block text-sm font-bold text-navy">IT Support</span><span className="mt-0.5 block text-sm text-slate-700">Devices, systems, access</span></span></span><ArrowRight className="dashboard-card-arrow h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
          </Link>
          <Link href="/cost-control" className="dashboard-card dashboard-card-interactive group flex min-h-28 items-center justify-between gap-3 rounded-2xl p-4">
            <span className="flex items-center gap-3"><span className="dashboard-card-icon h-10 w-10"><Calculator className="h-5 w-5" /></span><span><span className="block text-sm font-bold text-navy">Cost Control Group</span><span className="mt-0.5 block text-sm text-slate-700">Rates, vendors, documents</span></span></span><ArrowRight className="dashboard-card-arrow h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
          </Link>
          <Link href="/faqs" className="dashboard-card dashboard-card-interactive group flex min-h-28 items-center justify-between gap-3 rounded-2xl p-4">
            <span className="flex items-center gap-3"><span className="dashboard-card-icon h-10 w-10"><BookOpen className="h-5 w-5" /></span><span><span className="block text-sm font-bold text-navy">Help center</span><span className="mt-0.5 block text-sm text-slate-700">Browse FAQs and answers</span></span></span><ArrowRight className="dashboard-card-arrow h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
          </Link>
          <Link href="/tickets" className="dashboard-card dashboard-card-interactive group flex min-h-28 items-center justify-between gap-3 rounded-2xl p-4">
            <span className="flex items-center gap-3"><span className="dashboard-card-icon h-10 w-10"><TicketIcon className="h-5 w-5" /></span><span><span className="block text-sm font-bold text-navy">My requests</span><span className="mt-0.5 block text-sm text-slate-700">View statuses and updates</span></span></span><ArrowRight className="dashboard-card-arrow h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
          </Link>
        </section>
      </div>

      </div>
    </div>
  );
}

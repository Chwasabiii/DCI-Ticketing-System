"use client";

import { useState } from "react";
import type { ServiceDepartmentConfig } from "@/lib/service-departments";
import { getServiceTicketCategories } from "@/lib/service-departments";
import type { Ticket, TicketSlaPolicy } from "@/lib/types";
import { PRIORITY_COLORS } from "@/lib/ticket-theme";

const finalStatuses = ["resolved", "closed", "rejected"];
const palette = {
  blue: "#3978d4",
  violet: "#8061d8",
  red: "#dc5b60",
  amber: "#dc9418",
  green: "#159876",
  slate: "#7a8ba2"
};

type RangeDays = 7 | 14 | 30;
type TrendDay = { date: Date; incoming: number; resolved: number };

function isOverdue(ticket: Ticket, policies: TicketSlaPolicy[], now: number) {
  if (finalStatuses.includes(ticket.status)) return false;
  const due = ticket.due_date ? Date.parse(ticket.due_date) : Number.NaN;
  if (Number.isFinite(due) && due < now) return true;
  const priorityGroup = ["urgent", "high"].includes(ticket.priority) ? "high" : "standard";
  const policy = policies.find(item => item.priority_group === priorityGroup);
  const created = ticket.created_at ? Date.parse(ticket.created_at) : Number.NaN;
  return Boolean(policy && Number.isFinite(created)
    && now - created > policy.resolution_business_days * 86_400_000);
}

function Card({
  title,
  detail,
  children,
  className = ""
}: {
  title: string;
  detail: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_12px_rgba(20,40,75,0.035)] sm:p-6 ${className}`}>
      <div className="mb-5">
        <h3 className="text-sm font-semibold tracking-tight text-[#172b4d]">{title}</h3>
        <p className="mt-1 text-xs text-slate-500">{detail}</p>
      </div>
      {children}
    </section>
  );
}

function startOfLocalDay(date: Date) {
  const day = new Date(date);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

function formatChartDate(date: Date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC"
  }).format(date);
}

function TrendChart({ days }: { days: TrendDay[] }) {
  const width = 760;
  const height = 220;
  const left = 38;
  const right = 744;
  const top = 14;
  const bottom = 178;
  const max = Math.max(1, ...days.flatMap(day => [day.incoming, day.resolved]));
  const x = (index: number) => left + index * (right - left) / Math.max(1, days.length - 1);
  const y = (value: number) => bottom - value / max * (bottom - top);
  const points = (key: "incoming" | "resolved") => days.map((day, index) => `${x(index)},${y(day[key])}`).join(" ");
  const incomingTotal = days.reduce((sum, day) => sum + day.incoming, 0);
  const resolvedTotal = days.reduce((sum, day) => sum + day.resolved, 0);
  const dateLabel = formatChartDate;

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-2 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-800">
          <i className="h-2 w-2 rounded-full bg-[#3978d4]" />{incomingTotal} incoming
        </span>
        <span className="inline-flex items-center gap-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800">
          <i className="h-2 w-2 rounded-full bg-[#159876]" />{resolvedTotal} resolved
        </span>
        <span className={`ml-auto text-xs font-medium ${incomingTotal > resolvedTotal ? "text-amber-700" : "text-emerald-700"}`}>
          {incomingTotal > resolvedTotal ? `${incomingTotal - resolvedTotal} more received than resolved` : "Resolution is keeping pace"}
        </span>
      </div>
      <svg role="img" aria-label="Daily incoming and resolved ticket counts" viewBox={`0 0 ${width} ${height}`} className="h-44 w-full overflow-visible sm:h-52">
        <defs>
          <linearGradient id="incomingFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={palette.blue} stopOpacity=".16" />
            <stop offset="100%" stopColor={palette.blue} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.33, 0.66, 1].map((fraction, index) => {
          const lineY = top + fraction * (bottom - top);
          const value = Math.round(max * (1 - fraction));
          return <g key={index}>
            <line x1={left} x2={right} y1={lineY} y2={lineY} stroke="#e9eef5" strokeDasharray={index === 3 ? undefined : "3 5"} />
            <text x="0" y={lineY + 4} fill="#8996a8" fontSize="10">{value}</text>
          </g>;
        })}
        <polygon points={`${x(0)},${bottom} ${points("incoming")} ${x(days.length - 1)},${bottom}`} fill="url(#incomingFill)" />
        <polyline points={points("incoming")} fill="none" stroke={palette.blue} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={points("resolved")} fill="none" stroke={palette.green} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        {days.map((day, index) => (
          <g key={day.date.toISOString()}>
            <circle cx={x(index)} cy={y(day.incoming)} r="3.5" fill="white" stroke={palette.blue} strokeWidth="2" />
            <circle cx={x(index)} cy={y(day.resolved)} r="3.5" fill="white" stroke={palette.green} strokeWidth="2" />
          </g>
        ))}
      </svg>
      <div className="ml-9 flex justify-between text-[10px] text-slate-500">
        <span>{dateLabel(days[0].date)}</span>
        <span>{dateLabel(days[Math.floor((days.length - 1) / 2)].date)}</span>
        <span>{dateLabel(days[days.length - 1].date)}</span>
      </div>
    </>
  );
}

export function ProviderDashboardCharts({
  tickets,
  department,
  currentUserId,
  slaPolicies,
  onView,
  onStatus,
  onCategory,
  onPriority,
  activeFilters,
  onReset,
  renderedAt
}: {
  tickets: Ticket[];
  department: ServiceDepartmentConfig;
  currentUserId: string;
  slaPolicies: TicketSlaPolicy[];
  onView: (view: string) => void;
  onStatus: (status: string) => void;
  onCategory: (category: string) => void;
  onPriority: (priority: string) => void;
  activeFilters: string[];
  onReset: () => void;
  renderedAt: number;
}) {
  const [range, setRange] = useState<RangeDays>(14);
  const now = new Date(renderedAt);
  const weekStart = startOfLocalDay(now);
  weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
  const openTickets = tickets.filter(ticket => !finalStatuses.includes(ticket.status));
  const resolvedThisWeek = tickets.filter(ticket => finalStatuses.slice(0, 2).includes(ticket.status)
    && ticket.resolved_at && Date.parse(ticket.resolved_at) >= weekStart.getTime()).length;
  const overdue = openTickets.filter(ticket => isOverdue(ticket, slaPolicies, renderedAt)).length;
  const unassigned = openTickets.filter(ticket => !ticket.assigned_to).length;
  const assignedToMe = openTickets.filter(ticket => ticket.assigned_to === currentUserId).length;
  const awaitingUser = openTickets.filter(ticket => ticket.status === "waiting_for_info").length;

  const workload = [
    { label: "Overdue", value: overdue, action: () => onView("overdue"), color: palette.red, tone: "border-rose-100 bg-rose-50/70", urgent: true },
    { label: "Unassigned", value: unassigned, action: () => onView("unassigned"), color: palette.violet, tone: "border-violet-100 bg-violet-50/50", urgent: false },
    { label: "Assigned to me", value: assignedToMe, action: () => onView("assigned"), color: palette.blue, tone: "border-blue-100 bg-blue-50/50", urgent: false },
    { label: "Awaiting user", value: awaitingUser, action: () => onView("awaiting-user"), color: palette.amber, tone: "border-amber-100 bg-amber-50/60", urgent: false },
    { label: "Resolved this week", value: resolvedThisWeek, action: () => onView("resolved-week"), color: palette.green, tone: "border-emerald-100 bg-emerald-50/60", urgent: false }
  ];
  const statuses = ["open", "under_review", "assigned", "in_progress", "waiting_for_info"].map(status => ({
    label: status.replaceAll("_", " "),
    value: openTickets.filter(ticket => ticket.status === status).length,
    action: () => onStatus(status)
  }));
  const categories = department.categories.map(category => ({
    ...category,
    valueCount: tickets.filter(ticket => getServiceTicketCategories(ticket, department).some(item => item.value === category.value)).length
  })).filter(category => category.valueCount > 0).sort((a, b) => b.valueCount - a.valueCount);
  const priorities = ["urgent", "high", "medium", "low"].map(priority => ({
    priority,
    value: tickets.filter(ticket => ticket.priority === priority).length,
    color: PRIORITY_COLORS[priority as keyof typeof PRIORITY_COLORS]?.chart ?? palette.slate
  })).filter(item => item.value > 0).sort((a, b) => b.value - a.value);
  const maximumCategory = Math.max(1, ...categories.map(item => item.valueCount));
  const maximumPriority = Math.max(1, ...priorities.map(item => item.value));
  const days: TrendDay[] = Array.from({ length: range }, (_, index) => {
    const date = startOfLocalDay(now);
    date.setUTCDate(date.getUTCDate() - range + 1 + index);
    const nextDay = new Date(date);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const inDay = (value?: string | null) => Boolean(value && Date.parse(value) >= date.getTime() && Date.parse(value) < nextDay.getTime());
    return {
      date,
      incoming: tickets.filter(ticket => inDay(ticket.created_at)).length,
      resolved: tickets.filter(ticket => inDay(ticket.resolved_at)).length
    };
  });
  const totalOpen = openTickets.length;

  return (
    <div className="space-y-3" aria-label="Ticket analytics">
      <div className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <h2 className="text-sm font-semibold text-[#172b4d]">Ticket insights</h2>
          <p className="mt-0.5 text-xs text-slate-500">A live view of {department.name} workload</p>
        </div>
        {activeFilters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-slate-500">Queue filters</span>
            {activeFilters.map(filter => <span key={filter} className="rounded-full border border-blue-100 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-800">{filter}</span>)}
            <button type="button" onClick={onReset} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 focus-ring">Reset</button>
          </div>
        )}
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <Card title="Workload & status" detail={`${totalOpen} open tickets · Select a metric to filter the queue`}>
          {tickets.length === 0 ? <p className="rounded-xl bg-slate-50 py-8 text-center text-sm text-slate-500">No tickets in this department yet.</p> : <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {workload.map(item => (
                <button key={item.label} type="button" onClick={item.action} title={`${item.value} matching tickets`} className={`rounded-xl border p-3 text-left transition hover:-translate-y-0.5 hover:shadow-sm focus-ring ${item.tone} ${item.urgent ? "sm:col-span-1" : ""}`}>
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600"><i className="h-2 w-2 rounded-full" style={{ background: item.color }} />{item.label}</span>
                  <span className={`mt-1 block text-2xl font-bold tabular-nums ${item.urgent && item.value > 0 ? "text-rose-700" : "text-[#172b4d]"}`}>{item.value}</span>
                  <span className="mt-0.5 block text-[10px] text-slate-500">{tickets.length ? `${Math.round(item.value / tickets.length * 100)}% of tickets` : "0% of tickets"}</span>
                </button>
              ))}
            </div>
            <div className="mt-4 border-t border-slate-100 pt-3">
              <div className="mb-2 flex items-center justify-between"><h4 className="text-[10px] font-semibold uppercase tracking-[.12em] text-slate-400">Open by status</h4><span className="text-[10px] text-slate-400">{totalOpen} total</span></div>
              <div className="flex flex-wrap gap-1.5">
                {statuses.map(status => <button key={status.label} type="button" onClick={status.action} title={`${status.value} tickets`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-100 bg-white px-2.5 py-2 text-[11px] capitalize text-slate-600 transition hover:border-blue-200 hover:bg-blue-50/50 focus-ring"><span>{status.label}</span><b className="tabular-nums text-[#172b4d]">{status.value}</b></button>)}
              </div>
            </div>
          </>}
        </Card>

        <Card title="Category & priority" detail="Ranked by ticket volume · Select a bar to filter the queue">
          {tickets.length === 0 ? <p className="rounded-xl bg-slate-50 py-8 text-center text-sm text-slate-500">Charts will appear when tickets arrive.</p> : <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <h4 className="mb-3 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-400">Categories</h4>
              {categories.length === 0 ? <p className="py-2 text-xs text-slate-400">No categorized tickets.</p> : <div className="space-y-3">{categories.map((item, index) => <button key={item.value} type="button" title={`${item.valueCount} tickets (${Math.round(item.valueCount / tickets.length * 100)}%)`} onClick={() => onCategory(item.value)} className="block w-full rounded-md text-left focus-ring">
                <span className="mb-1 flex items-center justify-between gap-2 text-xs"><span className="truncate text-slate-600">{item.label}</span><span className="tabular-nums font-semibold text-slate-700">{item.valueCount}<span className="ml-1 text-[10px] font-normal text-slate-400">{Math.round(item.valueCount / tickets.length * 100)}%</span></span></span>
                <span className="block h-2 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full transition-all" style={{ width: `${item.valueCount / maximumCategory * 100}%`, background: [palette.blue, palette.violet, palette.green, palette.amber, palette.red, palette.slate][index % 6] }} /></span>
              </button>)}</div>}
            </div>
            <div>
              <h4 className="mb-3 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-400">Priority</h4>
              {priorities.length === 0 ? <p className="py-2 text-xs text-slate-400">No priority data.</p> : <div className="space-y-3">{priorities.map(item => <button key={item.priority} type="button" title={`${item.value} tickets (${Math.round(item.value / tickets.length * 100)}%)`} onClick={() => onPriority(item.priority)} className="block w-full rounded-md text-left focus-ring">
                <span className="mb-1 flex items-center justify-between gap-2 text-xs"><span className="capitalize text-slate-600">{item.priority}</span><span className="tabular-nums font-semibold text-slate-700">{item.value}<span className="ml-1 text-[10px] font-normal text-slate-400">{Math.round(item.value / tickets.length * 100)}%</span></span></span>
                <span className="block h-2 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full transition-all" style={{ width: `${item.value / maximumPriority * 100}%`, background: item.color }} /></span>
              </button>)}</div>}
            </div>
          </div>}
        </Card>

        <Card title="Ticket volume vs. resolution" detail="Daily ticket activity · Hover points for exact counts" className="xl:col-span-2">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="mr-auto text-[11px] text-slate-500">{range}-day view</span>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" aria-label="Trend date range">
              {([7, 14, 30] as const).map(value => <button key={value} type="button" aria-pressed={range === value} onClick={() => setRange(value)} className={`min-w-10 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${range === value ? "bg-[#172b4d] text-white shadow-sm" : "text-slate-600 hover:bg-white"}`}>{value}d</button>)}
            </div>
          </div>
          {days.some(day => day.incoming || day.resolved) ? <TrendChart days={days} /> : <p className="rounded-xl bg-slate-50 py-8 text-center text-sm text-slate-500">No ticket activity in this period.</p>}
        </Card>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { percentChange } from "@/lib/dashboard-insights";

type KpiKey = "firstResponseHours" | "averageResolutionHours" | "slaComplianceRate" | "overdueCount" | "repeatRate" | "ticketsPerAgent" | "backlog";
type Kpis = Record<KpiKey, number | null> & { handledPerAgent?: Record<string, number> };
type Targets = {
  first_response_hours: number;
  average_resolution_hours: number;
  sla_compliance_rate: number;
  overdue_count: number;
  repeat_rate: number;
  tickets_per_agent: number;
  backlog_count: number;
};
type DepartmentKpi = {
  departmentId: number | null;
  departmentName: string;
  ticketCount: number;
  averageResolutionHours: number | null;
  slaComplianceRate: number | null;
  assetReferences: string[];
};
type KpiPayload = { kpis: Kpis; previousKpis: Kpis; series: Record<KpiKey, Array<number | null>>; targets: Targets; departmentBreakdown: DepartmentKpi[] };
type AgentOption = { id: string; name: string };

function downloadDepartmentKpis(rows: DepartmentKpi[]) {
  const csvCell = (value: string | number) => {
    let text = String(value);
    if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const values = [
    ["Requester department", "Ticket count", "Average resolution hours", "SLA compliance", "Assets referenced"],
    ...rows.map((row) => [
      row.departmentName,
      String(row.ticketCount),
      row.averageResolutionHours === null ? "" : row.averageResolutionHours.toFixed(2),
      row.slaComplianceRate === null ? "" : `${(row.slaComplianceRate * 100).toFixed(1)}%`,
      row.assetReferences.join("; ")
    ])
  ];
  const csv = `\uFEFF${values.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "requester-department-kpis.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

const definitions: Array<{ key: KpiKey; label: string; target: keyof Targets; lowerIsBetter: boolean; format: (value: number | null) => string }> = [
  { key: "firstResponseHours", label: "First response", target: "first_response_hours", lowerIsBetter: true, format: (value) => value === null ? "—" : `${value.toFixed(1)}h` },
  { key: "averageResolutionHours", label: "Average resolution", target: "average_resolution_hours", lowerIsBetter: true, format: (value) => value === null ? "—" : `${value.toFixed(1)}h` },
  { key: "slaComplianceRate", label: "SLA compliance", target: "sla_compliance_rate", lowerIsBetter: false, format: (value) => value === null ? "—" : `${Math.round(value * 100)}%` },
  { key: "overdueCount", label: "Overdue", target: "overdue_count", lowerIsBetter: true, format: (value) => value === null ? "—" : `${Math.round(value)}` },
  { key: "repeatRate", label: "Repeat / reopen rate", target: "repeat_rate", lowerIsBetter: true, format: (value) => value === null ? "—" : `${Math.round(value * 100)}%` },
  { key: "ticketsPerAgent", label: "Avg tickets per agent", target: "tickets_per_agent", lowerIsBetter: false, format: (value) => value === null ? "—" : `${value.toFixed(1)}` },
  { key: "backlog", label: "Current backlog", target: "backlog_count", lowerIsBetter: true, format: (value) => value === null ? "—" : `${Math.round(value)}` }
];

function targetLabel(key: KpiKey, value: number) {
  if (key === "slaComplianceRate" || key === "repeatRate") return `${Math.round(value * 100)}%`;
  if (key === "firstResponseHours" || key === "averageResolutionHours") return `${value}h`;
  return `${value}`;
}

function Sparkline({ values, negative }: { values: Array<number | null>; negative: boolean }) {
  const finite = values.filter((value): value is number => value !== null && Number.isFinite(value));
  const max = Math.max(1, ...finite);
  const points = values.map((value, index) => `${values.length < 2 ? 0 : (index / (values.length - 1)) * 100},${value === null ? 32 : 30 - (Math.max(0, value) / max) * 26}`).join(" ");
  return <svg aria-hidden="true" viewBox="0 0 100 34" preserveAspectRatio="none" className="h-8 w-20 shrink-0">
    <polyline fill="none" stroke={negative ? "#d97706" : "#64748b"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={points} />
  </svg>;
}

function targetMiss(value: number | null, target: number, lowerIsBetter: boolean) {
  if (value === null) return false;
  return lowerIsBetter ? value > target : value < target;
}

function missIsSevere(value: number | null, target: number, lowerIsBetter: boolean) {
  if (value === null) return false;
  if (target === 0) return lowerIsBetter && value >= 3;
  const ratio = value / target;
  return lowerIsBetter ? ratio >= 1.5 : ratio <= 0.8;
}

export function KpiDashboard({
  agents,
  categories,
  initialFrom,
  initialTo,
  teamId,
  requesterDepartmentId
}: {
  agents: AgentOption[];
  categories: string[];
  initialFrom: string;
  initialTo: string;
  teamId?: number | null;
  requesterDepartmentId?: number | "none" | null;
}) {
  const [kpiPayload, setKpiPayload] = useState<KpiPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [agent, setAgent] = useState("");
  const [category, setCategory] = useState("");

  useEffect(() => {
    const params = new URLSearchParams({ resource: "kpis", from, to });
    if (teamId) params.set("team", String(teamId));
    if (requesterDepartmentId !== null && requesterDepartmentId !== undefined) {
      params.set("requester_department_id", String(requesterDepartmentId));
    }
    if (agent) params.set("agent", agent);
    if (category) params.set("category", category);
    let active = true;
    const load = () => {
      void fetch(`/api?${params}`, { cache: "no-store" }).then(async (response) => {
        const payload = await response.json() as KpiPayload & { error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Could not load KPI data.");
        if (active) { setKpiPayload(payload); setError(null); }
      }).catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load KPI data."); });
    };
    load();
    const interval = window.setInterval(load, 45_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [from, to, agent, category, teamId, requesterDepartmentId]);

  const payload = kpiPayload;
  const agentAverage = (kpis?: Kpis) => {
    if (!kpis) return null;
    if (agent) return kpis.handledPerAgent?.[agent] ?? 0;
    const count = agents.length;
    return count ? Object.values(kpis.handledPerAgent ?? {}).reduce((sum, value) => sum + value, 0) / count : 0;
  };

  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <div className="flex flex-wrap items-end gap-2"><h2 className="mr-auto text-lg font-bold text-navy">Service KPIs</h2>
      <label className="grid gap-1 text-xs font-medium text-slate-700">From<input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className="min-h-9 rounded-lg border border-slate-300 px-2" /></label>
      <label className="grid gap-1 text-xs font-medium text-slate-700">To<input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className="min-h-9 rounded-lg border border-slate-300 px-2" /></label>
      <label className="grid gap-1 text-xs font-medium text-slate-700">Agent<select value={agent} onChange={(event) => setAgent(event.target.value)} className="min-h-9 rounded-lg border border-slate-300 px-2"><option value="">All agents</option>{agents.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="grid gap-1 text-xs font-medium text-slate-700">Category<select value={category} onChange={(event) => setCategory(event.target.value)} className="min-h-9 rounded-lg border border-slate-300 px-2"><option value="">All categories</option>{categories.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></label>
    </div>
    {error && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{definitions.map((definition) => {
      const current = definition.key === "ticketsPerAgent" ? agentAverage(payload?.kpis) : payload?.kpis[definition.key] ?? null;
      const previous = definition.key === "ticketsPerAgent" ? agentAverage(payload?.previousKpis) : payload?.previousKpis[definition.key] ?? null;
      const target = payload?.targets[definition.target];
      const missed = target !== undefined && targetMiss(current, target, definition.lowerIsBetter);
      const severe = target !== undefined && missIsSevere(current, target, definition.lowerIsBetter);
      const change = percentChange(current, previous);
      const improved = change !== null && (definition.lowerIsBetter ? change < 0 : change > 0);
      const sparkValues = definition.key === "ticketsPerAgent"
        ? (payload?.series.ticketsPerAgent ?? [])
        : (payload?.series[definition.key] ?? []);
      return <article key={definition.key} className={`flex min-w-0 items-center justify-between gap-2 rounded-xl border p-3 ${missed ? severe ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50" : "border-transparent bg-slate-50"}`}>
        <div className="min-w-0"><p className="truncate text-xs font-medium text-slate-700">{definition.label}</p><p className="mt-1 text-xl font-bold tabular-nums text-navy">{definition.format(current)}</p>
          {target !== undefined && <p className="mt-0.5 text-[11px] text-slate-600">Target {definition.lowerIsBetter ? "≤" : "≥"} {targetLabel(definition.key, target)}</p>}
          <p className={`mt-0.5 text-[11px] font-semibold ${change === null ? "text-slate-600" : improved ? "text-emerald-700" : change === 0 ? "text-slate-600" : "text-rose-700"}`}>
            {change === null ? "No prior-period comparison" : `${change > 0 ? "↑" : change < 0 ? "↓" : "→"} ${Math.abs(change).toFixed(0)}% vs. prior period`}
          </p>
        </div>
        <Sparkline values={sparkValues} negative={missed} />
      </article>;
    })}</div>
    <p className="text-xs leading-5 text-slate-600">First response and resolution are elapsed calendar hours. SLA compliance uses configured business-day deadlines. Trends compare the selected date range with the immediately preceding range of equal length.</p>
    <section aria-labelledby="department-kpi-title" className="overflow-hidden rounded-xl border border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div><h3 id="department-kpi-title" className="font-bold text-navy">Tickets by requester department</h3><p className="mt-0.5 text-xs text-slate-500">Counts, resolution time, and SLA compliance use the current filters above.</p></div>
        <button type="button" disabled={!payload?.departmentBreakdown.length} onClick={() => payload && downloadDepartmentKpis(payload.departmentBreakdown)} className="focus-ring inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"><Download className="h-3.5 w-3.5" />Export CSV</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-600"><tr><th scope="col" className="px-4 py-2.5">Requester department</th><th scope="col" className="px-4 py-2.5 text-right">Tickets</th><th scope="col" className="px-4 py-2.5 text-right">Average resolution</th><th scope="col" className="px-4 py-2.5 text-right">SLA compliance</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {(payload?.departmentBreakdown ?? []).map((row) => {
              const queueParams = new URLSearchParams({ requester_department_id: String(row.departmentId ?? "none") });
              if (teamId) queueParams.set("team", String(teamId));
              return <tr key={row.departmentId ?? "none"}>
              <th scope="row" className="px-4 py-3 font-medium text-navy"><Link className="focus-ring rounded-sm hover:text-accent hover:underline" href={`/dashboard?${queueParams.toString()}`}>{row.departmentName}</Link></th>
              <td className="px-4 py-3 text-right tabular-nums text-slate-700">{row.ticketCount}</td>
              <td className="px-4 py-3 text-right tabular-nums text-slate-700">{row.averageResolutionHours === null ? "—" : `${row.averageResolutionHours.toFixed(1)}h`}</td>
              <td className="px-4 py-3 text-right tabular-nums text-slate-700">{row.slaComplianceRate === null ? "—" : `${Math.round(row.slaComplianceRate * 100)}%`}</td>
            </tr>;
            })}
            {payload && payload.departmentBreakdown.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-500">No tickets match these filters.</td></tr>}
            {!payload && <tr><td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-500">Department metrics load with KPI data.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  </section>;
}

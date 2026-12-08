import Link from "next/link";
import { ArrowRight, BarChart3, Calculator, Clock3, FileText } from "lucide-react";
import type { Ticket, TicketSlaPolicy } from "@/lib/types";
import { TicketTable } from "@/components/tickets/ticket-table";

export function CostControlDashboard({ tickets, name, slaPolicies = [] }: { tickets: Ticket[]; name: string | null; slaPolicies?: TicketSlaPolicy[] }) {
  const active = tickets.filter((ticket) => !["resolved", "closed", "rejected"].includes(ticket.status));
  const waiting = tickets.filter((ticket) => ticket.status === "waiting_for_info");
  const resolved = tickets.filter((ticket) => ["resolved", "closed"].includes(ticket.status));

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <header className="brand-page-hero overflow-hidden rounded-3xl p-6 shadow-brand-hero sm:p-9">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-dci-gold-soft"><Calculator className="h-4 w-4" />Cost Control Group workspace</span>
            <h1 className="mt-5 text-3xl font-bold sm:text-4xl">Welcome{ name ? `, ${name.split(" ")[0]}` : ""}</h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-neutral-100">Track Cost Control Group requests, workload, and service level performance.</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Link href="/performance" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-semibold text-white hover:bg-white/15"><BarChart3 className="h-4 w-4" />KPI score</Link>
            <Link href="/inbox" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-dci-charcoal hover:bg-neutral-100">Open team inbox <ArrowRight className="h-4 w-4" /></Link>
          </div>
        </div>
      </header>

      <section aria-label="Cost Control Group ticket summary" className="grid gap-4 sm:grid-cols-3">
        {[
          { label: "Active CCG tickets", value: active.length, icon: FileText },
          { label: "Waiting for information", value: waiting.length, icon: Clock3 },
          { label: "Resolved", value: resolved.length, icon: Calculator }
        ].map(({ label, value, icon: Icon }) => <div key={label} className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-soft"><span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent"><Icon className="h-5 w-5" /></span><span><span className="block text-2xl font-bold text-navy">{value}</span><span className="text-sm text-slate-500">{label}</span></span></div>)}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft sm:p-6">
        <div className="mb-4 flex items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.14em] text-accent">Cost Control Group</p><h2 className="mt-1 text-xl font-bold text-navy">Recent team tickets</h2></div><Link href="/inbox" className="text-sm font-semibold text-accent hover:underline">Go to inbox</Link></div>
        <TicketTable tickets={tickets.slice(0, 8)} slaPolicies={slaPolicies} />
      </section>
    </div>
  );
}

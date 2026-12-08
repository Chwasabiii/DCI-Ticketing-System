"use client";

import { useState, useTransition } from "react";
import { saveAsset, updateTicketAutomationConfig } from "@/lib/actions";
import type { Asset, ManagedProfile, RequesterDepartment } from "@/lib/types";

type KpiTargets = { first_response_hours: number; average_resolution_hours: number; sla_compliance_rate: number; overdue_count: number; repeat_rate: number; tickets_per_agent: number; backlog_count: number };

export function AssetManagement({ assets, users, departments, maxOpenTickets, repeatThreshold, repeatMatchWindowDays, kpiTargets, showAutomationSettings = true }: {
  assets: Asset[];
  users: Array<Pick<ManagedProfile, "id" | "full_name" | "email" | "user_side" | "status">>;
  departments: RequesterDepartment[];
  maxOpenTickets: number;
  repeatThreshold: number;
  repeatMatchWindowDays: number;
  kpiTargets: KpiTargets;
  showAutomationSettings?: boolean;
}) {
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<Asset | null>(null);
  const [pending, startTransition] = useTransition();
  function save(formData: FormData) {
    startTransition(async () => {
      const result = await saveAsset(formData);
      setMessage("error" in result ? result.error ?? "Could not save asset." : result.success ?? "Saved.");
      if (!("error" in result)) setEditing(null);
    });
  }
  function saveConfig(formData: FormData) {
    startTransition(async () => {
      const result = await updateTicketAutomationConfig(formData);
      setMessage("error" in result ? result.error ?? "Could not save settings." : result.success ?? "Saved.");
    });
  }
  return <div className="space-y-6">
    <form key={editing?.id ?? "new"} action={save} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 md:grid-cols-3">
      <h2 className="text-lg font-bold text-navy md:col-span-3">{editing ? `Edit ${editing.property_number}` : "Add an asset"}</h2>
      {editing && <input type="hidden" name="asset_id" value={editing.id} />}
      <label className="grid gap-1 text-sm">Property number<input required name="property_number" maxLength={80} defaultValue={editing?.property_number} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Name<input required name="name" maxLength={200} defaultValue={editing?.name} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Asset type<select name="asset_type" defaultValue={editing?.asset_type ?? "other"} className="min-h-10 rounded-lg border border-slate-200 px-3"><option value="pc">PC</option><option value="laptop">Laptop</option><option value="printer">Printer</option><option value="monitor">Monitor</option><option value="peripheral">Peripheral</option><option value="other">Other</option></select></label>
      <label className="grid gap-1 text-sm">Brand<input name="brand" maxLength={120} defaultValue={editing?.brand ?? ""} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Model<input name="model" maxLength={120} defaultValue={editing?.model ?? ""} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Assigned user<select name="assigned_to" defaultValue={editing?.assigned_to ?? ""} className="min-h-10 rounded-lg border border-slate-200 px-3"><option value="">Unassigned</option>{users.filter((user) => user.user_side === "client" && user.status === "active").map((user) => <option key={user.id} value={user.id}>{user.full_name ?? user.email}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Purchase date<input type="date" name="date_purchased" defaultValue={editing?.date_purchased ?? ""} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Cubicle / location<input name="cubicle_or_location" maxLength={160} defaultValue={editing?.cubicle_or_location ?? ""} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Requester department<select name="department_id" defaultValue={editing?.department_id ?? ""} className="min-h-10 rounded-lg border border-slate-200 px-3"><option value="">Not department-specific</option>{departments.filter((department) => department.is_active || department.id === editing?.department_id).map((department) => <option key={department.id} value={department.id}>{department.name}{department.is_active ? "" : " · Inactive"}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Status<select name="status" defaultValue={editing?.status ?? "active"} className="min-h-10 rounded-lg border border-slate-200 px-3"><option value="active">Active</option><option value="maintenance">Maintenance</option><option value="retired">Retired</option></select></label>
      <label className="grid gap-1 text-sm md:col-span-3">Description<textarea name="description" maxLength={2000} rows={2} defaultValue={editing?.description ?? ""} className="rounded-lg border border-slate-200 px-3 py-2" /></label>
      <button disabled={pending} className="min-h-10 rounded-lg bg-navy px-4 text-sm font-semibold text-white disabled:opacity-60">Save asset</button>
      {editing && <button type="button" onClick={() => setEditing(null)} className="min-h-10 rounded-lg border border-slate-200 px-4 text-sm">Cancel edit</button>}
    </form>
    {showAutomationSettings && <form action={saveConfig} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 xl:grid-cols-4">
      <h2 className="w-full text-lg font-bold text-navy sm:col-span-2 xl:col-span-4">Automation settings</h2>
      <label className="grid gap-1 text-sm">Maximum open tickets per agent<input name="max_open_tickets" type="number" min={1} max={1000} defaultValue={maxOpenTickets} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Repeat issue review threshold<input name="repeat_threshold" type="number" min={2} max={100} defaultValue={repeatThreshold} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Repeat issue matching window (days)<input name="repeat_match_window_days" type="number" min={1} max={365} defaultValue={repeatMatchWindowDays} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">First response target (hours)<input name="first_response_hours" type="number" min={0.1} max={10000} step="0.1" defaultValue={kpiTargets.first_response_hours} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Average resolution target (hours)<input name="average_resolution_hours" type="number" min={0.1} max={10000} step="0.1" defaultValue={kpiTargets.average_resolution_hours} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">SLA compliance target (%)<input name="sla_compliance_percent" type="number" min={0} max={100} step="0.1" defaultValue={kpiTargets.sla_compliance_rate * 100} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Maximum overdue tickets<input name="overdue_count" type="number" min={0} defaultValue={kpiTargets.overdue_count} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Repeat/reopen rate target (%)<input name="repeat_percent" type="number" min={0} max={100} step="0.1" defaultValue={kpiTargets.repeat_rate * 100} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Average tickets per agent target<input name="tickets_per_agent" type="number" min={0} max={10000} step="0.1" defaultValue={kpiTargets.tickets_per_agent} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <label className="grid gap-1 text-sm">Maximum backlog<input name="backlog_count" type="number" min={0} defaultValue={kpiTargets.backlog_count} className="min-h-10 rounded-lg border border-slate-200 px-3" /></label>
      <button disabled={pending} className="min-h-10 self-end rounded-lg border border-slate-200 px-4 text-sm font-semibold text-navy disabled:opacity-60">Save settings and KPI targets</button>
    </form>}
    <section id="assets" className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><h2 className="p-5 text-lg font-bold text-navy">Assets ({assets.length})</h2><div className="overflow-x-auto"><table className="min-w-[900px] w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-600"><tr><th className="p-3">Property number</th><th className="p-3">Asset</th><th className="p-3">Location</th><th className="p-3">Purchase date</th><th className="p-3">Department</th><th className="p-3">Assigned user</th><th className="p-3">Status</th><th className="p-3">Action</th></tr></thead><tbody className="divide-y divide-slate-100">{assets.map((asset) => <tr key={asset.id}><td className="p-3 font-semibold">{asset.property_number}</td><td className="p-3"><span className="capitalize">{asset.asset_type}</span><span className="block text-xs text-slate-500">{[asset.brand, asset.model, asset.name].filter(Boolean).join(" ")}</span></td><td className="p-3">{asset.cubicle_or_location ?? "—"}</td><td className="p-3">{asset.date_purchased ?? "—"}</td><td className="p-3">{asset.department?.name ?? "—"}</td><td className="p-3">{users.find((user) => user.id === asset.assigned_to)?.full_name ?? "Unassigned"}</td><td className="p-3 capitalize">{asset.status}</td><td className="p-3"><button type="button" onClick={() => setEditing(asset)} className="font-semibold text-accent">Edit</button></td></tr>)}</tbody></table></div></section>
    {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
  </div>;
}

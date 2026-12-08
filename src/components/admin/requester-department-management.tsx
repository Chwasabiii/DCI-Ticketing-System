"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { saveRequesterDepartment } from "@/lib/actions";
import type { RequesterDepartment } from "@/lib/types";

export function RequesterDepartmentManagement({ departments }: { departments: RequesterDepartment[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<RequesterDepartment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      setError(null);
      setNotice(null);
      const result = await saveRequesterDepartment(formData);
      if (result.error) {
        setError(result.error);
        return;
      }
      setNotice(result.success ?? "Requester department saved.");
      setEditing(null);
      router.refresh();
    });
  }

  return <section className="grid gap-5 rounded-2xl border border-slate-200 bg-white p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
    <div>
      <h2 className="text-lg font-bold text-navy">Requester departments</h2>
      <p className="mt-1 text-sm leading-5 text-slate-600">These are organizational departments, separate from the service teams that receive tickets.</p>
      <form key={editing?.id ?? "new"} onSubmit={submit} className="mt-4 grid gap-3">
        {editing && <input type="hidden" name="department_id" value={editing.id} />}
        <label className="grid gap-1 text-sm font-medium text-slate-700">Department name
          <input required name="name" maxLength={120} defaultValue={editing?.name ?? ""} className="min-h-10 rounded-lg border border-slate-200 px-3" />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Code (optional)
          <input name="code" maxLength={30} defaultValue={editing?.code ?? ""} className="min-h-10 rounded-lg border border-slate-200 px-3" />
        </label>
        {editing && <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="is_active" value="true" checked={editing.is_active} onChange={(event) => setEditing({ ...editing, is_active: event.target.checked })} className="h-4 w-4 rounded border-slate-300 text-accent focus:ring-theme-accent" />
          Active and available for new requesters
          <input type="hidden" name="is_active" value={editing.is_active ? "true" : "false"} />
        </label>}
        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-navy px-4 text-sm font-semibold text-white disabled:opacity-60">{pending ? "Saving…" : editing ? "Save changes" : "Add department"}</button>
          {editing && <button type="button" disabled={pending} onClick={() => { setEditing(null); setError(null); }} className="min-h-10 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700">Cancel</button>}
        </div>
      </form>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-100 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr><th className="py-2 pr-3">Department</th><th className="py-2 pr-3">Status</th><th className="py-2">Action</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {departments.map((department) => <tr key={department.id}>
            <td className="py-3 pr-3"><span className="font-semibold text-slate-800">{department.name}</span>{department.code && <span className="ml-2 text-xs text-slate-500">{department.code}</span>}</td>
            <td className="py-3 pr-3"><span className={department.is_active ? "text-emerald-700" : "text-slate-500"}>{department.is_active ? "Active" : "Inactive"}</span></td>
            <td className="py-3"><button type="button" onClick={() => { setEditing(department); setError(null); setNotice(null); }} className="font-semibold text-accent hover:underline">Edit</button></td>
          </tr>)}
          {departments.length === 0 && <tr><td colSpan={3} className="py-5 text-center text-slate-500">No requester departments have been added.</td></tr>}
        </tbody>
      </table>
    </div>
  </section>;
}

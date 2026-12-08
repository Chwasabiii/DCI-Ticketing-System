"use client";

import { useActionState, useState } from "react";
import { updateOwnRequesterDepartment } from "@/lib/actions";
import type { RequesterDepartment } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";

const selectClass = "min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 shadow-sm outline-none transition focus:border-theme-accent focus:ring-4 focus:ring-theme-accent disabled:bg-slate-50";

export function RequesterDepartmentForm({
  currentDepartment,
  departments
}: {
  currentDepartment: RequesterDepartment | null;
  departments: RequesterDepartment[];
}) {
  const [state, formAction, isPending] = useActionState(updateOwnRequesterDepartment, null);
  const currentDepartmentIsActive = currentDepartment?.is_active ?? false;
  const [selectedDepartmentId, setSelectedDepartmentId] = useState(
    currentDepartment?.is_active ? String(currentDepartment.id) : ""
  );
  const hasActiveDepartments = departments.some((department) => department.is_active);

  return (
    <div className="mt-4 max-w-xl">
      {currentDepartment && !currentDepartmentIsActive && (
        <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Your current department, {currentDepartment.name}, is inactive. Choose an active department to continue submitting tickets.
        </p>
      )}
      {!currentDepartment && (
        <p className="mb-3 text-sm text-slate-600">Choose your organizational department. You’ll need one before submitting a new ticket.</p>
      )}
      <form action={formAction} aria-busy={isPending || undefined} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
          Requester department
          <select
            name="requester_department_id"
            required
            disabled={isPending || !hasActiveDepartments}
            value={selectedDepartmentId}
            onChange={(event) => setSelectedDepartmentId(event.target.value)}
            className={selectClass}
          >
            <option value="" disabled>Select an active department</option>
            {departments.filter((department) => department.is_active).map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}{department.code ? ` (${department.code})` : ""}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" loading={isPending} disabled={!hasActiveDepartments} className="self-end">
          {isPending ? "Saving…" : "Save department"}
        </Button>
      </form>
      {!hasActiveDepartments && <p className="mt-2 text-sm text-slate-600">No active departments are available. Contact an administrator.</p>}
      {state?.error && <div className="mt-3"><FeedbackMessage type="error">{state.error}</FeedbackMessage></div>}
      {state?.success && <div className="mt-3"><FeedbackMessage type="success">Department updated. New tickets will use this department; existing tickets are unchanged.</FeedbackMessage></div>}
    </div>
  );
}

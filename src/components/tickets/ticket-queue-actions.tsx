"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, CircleCheck, LoaderCircle, Send, UserPlus } from "lucide-react";
import { claimTeamTicket, updateTicketStatus } from "@/lib/actions";
import { useConfirmDialog } from "@/components/ui/use-confirm-dialog";
import type { Profile, Ticket, TicketSlaPolicy, TicketStatus } from "@/lib/types";
import { getTicketSlaIndicators } from "@/lib/utils";

const quickStatuses = [
  ["open", "Open"],
  ["under_review", "Under review"],
  ["assigned", "Assigned"],
  ["in_progress", "In progress"],
  ["waiting_for_info", "Waiting for info"],
  ["resolved", "Resolved"]
] as const;

type QueueActionProps = {
  ticket: Ticket;
  employees: Profile[];
  canAssign: boolean;
  canChangeStatus: boolean;
  canClaim: boolean;
  currentUserId: string;
  slaPolicies: TicketSlaPolicy[];
  variant?: "row" | "panel";
  claimOnly?: boolean;
};

export function TicketQueueActions(props: QueueActionProps) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const syncKey = `${props.ticket.id}-${props.ticket.status}-${props.ticket.resolution_notes ?? ""}`;
  return (
    <>
      {confirmDialog}
      <TicketQueueActionsInner key={syncKey} {...props} confirm={confirm} />
    </>
  );
}

function TicketQueueActionsInner({
  ticket,
  canAssign,
  canChangeStatus,
  canClaim,
  currentUserId,
  slaPolicies,
  variant = "row",
  claimOnly = false,
  confirm
}: QueueActionProps & { confirm: ReturnType<typeof useConfirmDialog>["confirm"] }) {
  const router = useRouter();
  const [status, setStatus] = useState<TicketStatus>(ticket.status as TicketStatus);
  const [resolutionNotes, setResolutionNotes] = useState(ticket.resolution_notes ?? "");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const activeTicket = !["resolved", "closed", "rejected"].includes(ticket.status);
  const slaAtRisk = getTicketSlaIndicators(ticket, slaPolicies)
    .some((indicator) => indicator.state === "warning" || indicator.state === "breached");
  const canClaimTicket = canClaim && activeTicket && ticket.assigned_to !== currentUserId
    && (!ticket.assigned_to || slaAtRisk);

  async function submitClaim() {
    const isTakeover = Boolean(ticket.assigned_to);
    if (isTakeover && !await confirm({
      title: "Take over this ticket?",
      description: "The current owner will be replaced so you can help protect the ticket’s SLA.",
      confirmLabel: "Take over ticket"
    })) return;

    const form = new FormData();
    form.set("ticket_id", String(ticket.id));
    startTransition(async () => {
      const result = await claimTeamTicket(form);
      setMessage("error" in result ? result.error ?? "Could not claim ticket." : result.success ?? "Ticket assigned to you.");
      if (!("error" in result)) router.refresh();
    });
  }

  async function submitStatus(requestedStatus: TicketStatus = status) {
    if (!activeTicket) {
      setMessage("This ticket is complete. The requester must reopen it before its status can change.");
      return;
    }
    if (requestedStatus === "resolved" && (resolutionNotes.trim().length < 10 || resolutionNotes.trim().length > 5000)) {
      setMessage("Add a resolution note with at least 10 characters describing the root cause and fix before resolving.");
      return;
    }
    if (requestedStatus === "resolved" && ticket.status !== "resolved" && !await confirm({ title: "Submit this resolution?", description: "The requester will be notified that the ticket was resolved.", confirmLabel: "Submit resolution" })) return;
    const form = new FormData();
    form.set("ticket_id", String(ticket.id));
    form.set("status", requestedStatus);
    form.set("resolution_notes", resolutionNotes);
    startTransition(async () => {
      const result = await updateTicketStatus(form);
      setMessage("error" in result ? result.error ?? "Could not update status." : result.success ?? "Status updated.");
      if (!("error" in result)) router.refresh();
    });
  }

  const canAssignActive = canAssign && activeTicket;
  const canChangeStatusActive = canChangeStatus && activeTicket;
  if (variant === "row" ? !canClaimTicket : !canAssignActive && !canChangeStatusActive && !canClaimTicket) return null;
  if (variant === "panel" && claimOnly) {
    return (
      <div className="p-4 sm:p-5">
        {canClaimTicket && <button type="button" onClick={() => void submitClaim()} disabled={pending} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-accent-soft bg-accent-soft px-4 text-sm font-semibold text-accent transition hover:border-accent disabled:opacity-60">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}{ticket.assigned_to ? "Take over ticket" : "Claim this ticket"}</button>}
        {message && <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-xs leading-5 ${message.toLowerCase().includes("could not") ? "bg-red-50 text-red-700" : "bg-slate-50 text-slate-600"}`}>{message}</p>}
      </div>
    );
  }

  const statusLabel = quickStatuses.find(([value]) => value === ticket.status)?.[1] ?? ticket.status;
  const statusControl = canChangeStatusActive && (
    <label className={`grid gap-1.5 text-xs font-semibold text-slate-600 ${variant === "panel" ? "w-full" : "min-w-40 flex-1"}`}>
      Status
      <select value={status} onChange={(event) => setStatus(event.target.value as TicketStatus)} disabled={pending} className="min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus-ring">
        {quickStatuses.map(([value, label]) => (
          <option key={value} value={value}>
            {ticket.request_type === "incident_report" && value === "under_review"
              ? "IT inspection"
              : ticket.request_type === "incident_report" && value === "in_progress"
                ? "Root cause analysis"
                : label}
          </option>
        ))}
      </select>
    </label>
  );
  const resolutionControl = canChangeStatus && activeTicket && (
    <label className={`grid gap-1.5 text-xs font-semibold text-slate-600 ${variant === "panel" ? "w-full" : "min-w-56 flex-[2]"}`}>
      <span className="flex items-center justify-between gap-2">
        <span>{ticket.request_type === "incident_report" ? "Inspection and root cause findings" : "Resolution summary"}</span>
        <span className="font-normal text-slate-400">{resolutionNotes.length} characters</span>
      </span>
      <textarea
        value={resolutionNotes}
        onChange={(event) => setResolutionNotes(event.target.value)}
        rows={variant === "panel" ? 5 : 2}
        required={ticket.request_type === "incident_report"}
        placeholder={ticket.request_type === "incident_report" ? "Document the investigation and corrective action." : "Summarize the fix and any useful next steps…"}
        disabled={pending}
        className={`w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal leading-6 placeholder:text-slate-400 focus:border-theme-accent focus:ring-4 focus:ring-theme-accent focus:outline-none disabled:bg-slate-50 ${variant === "panel" ? "min-h-32" : "min-h-20"}`}
      />
      {variant === "panel" && <span className="font-normal leading-5 text-slate-500">This summary will be shared with the requester when you submit the resolution.</span>}
    </label>
  );

  if (variant === "panel") {
    return (
      <div className="p-4 sm:p-5">
        {canClaimTicket && <button type="button" onClick={() => void submitClaim()} disabled={pending} className="mb-4 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-accent-soft bg-accent-soft px-4 text-sm font-semibold text-accent transition hover:border-accent disabled:opacity-60">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}{ticket.assigned_to ? "Take over ticket" : "Claim this ticket"}</button>}
        <div className="mb-5 flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-accent shadow-sm ring-1 ring-slate-200"><CircleCheck className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">Current stage</p>
            <p className="mt-0.5 truncate text-sm font-semibold text-slate-800">{statusLabel}</p>
          </div>
          <Check aria-hidden="true" className="h-4 w-4 text-emerald-600" />
        </div>
        <div className="space-y-4">
          {statusControl}
          {resolutionControl}
        </div>
        {canChangeStatusActive && <div className="mt-5 space-y-2.5 border-t border-slate-100 pt-4">
          <button type="button" onClick={() => void submitStatus()} disabled={pending} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60">{pending && <LoaderCircle className="h-4 w-4 animate-spin" />}Save status update</button>
          {activeTicket && <button type="button" onClick={() => void submitStatus("resolved")} disabled={pending} className="button-primary inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm transition disabled:opacity-60">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Submit resolution</button>}
        </div>}
        {message && <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-xs leading-5 ${message.toLowerCase().includes("could not") || message.toLowerCase().includes("add the") ? "bg-red-50 text-red-700" : "bg-slate-50 text-slate-600"}`}>{message}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3 sm:pl-[4.75rem]">
      {canClaimTicket && <button type="button" onClick={() => void submitClaim()} disabled={pending} className="button-primary inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm transition disabled:opacity-60">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}{ticket.assigned_to ? "Take over ticket" : "Claim ticket"}</button>}
      {message && <span role="status" className="w-full text-xs text-slate-600">{message}</span>}
    </div>
  );
}

import { cn, titleCase } from "@/lib/utils";
import { PRIORITY_COLORS } from "@/lib/ticket-theme";

const statusStyles: Record<string, string> = {
  open: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20",
  under_review: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20",
  assigned: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20",
  in_progress: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20",
  waiting_for_info: "bg-status-on-hold-bg text-status-on-hold ring-status-on-hold/20",
  resolved: "bg-status-awaiting-bg text-status-awaiting ring-status-awaiting/20",
  closed: "bg-status-completed-bg text-status-completed ring-status-completed/20",
  completed: "bg-status-completed-bg text-status-completed ring-status-completed/20",
  overdue: "bg-status-overdue-bg text-status-overdue ring-status-overdue/20",
  rejected: "bg-status-rejected-bg text-status-rejected ring-status-rejected/20",
  urgent: "bg-red-50 text-red-700 ring-red-200",
  high: "bg-orange-50 text-orange-700 ring-orange-200",
  low: "bg-slate-100 text-slate-700 ring-slate-200",
  planned: "bg-violet-50 text-violet-700 ring-violet-200",
  ongoing: "bg-green-50 text-green-700 ring-green-200",
  confidential: "bg-violet-50 text-violet-700 ring-violet-200",
  service_request: "bg-accent-soft text-accent ring-accent-soft",
  access_request: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  incident_report: "bg-orange-50 text-orange-700 ring-orange-200"
};

export function Badge({
  value,
  className
}: {
  value?: string | null;
  className?: string;
}) {
  const normalized = value ?? "unset";
  const priorityPalette = normalized in PRIORITY_COLORS ? PRIORITY_COLORS[normalized as keyof typeof PRIORITY_COLORS] : null;

  return (
    <span
      style={priorityPalette ? {
        color: priorityPalette.foreground,
        backgroundColor: priorityPalette.background,
        borderColor: `color-mix(in srgb, ${priorityPalette.foreground} 20%, transparent)`
      } : undefined}
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
        priorityPalette ? "border" : cn("ring-1", statusStyles[normalized] ?? "bg-slate-100 text-slate-700 ring-slate-200"),
        className
      )}
    >
      {titleCase(normalized)}
    </span>
  );
}

const ticketStatusStyles: Record<string, string> = {
  open: "border-status-in-progress/20 bg-status-in-progress-bg text-status-in-progress",
  under_review: "border-status-in-progress/20 bg-status-in-progress-bg text-status-in-progress",
  assigned: "border-status-in-progress/20 bg-status-in-progress-bg text-status-in-progress",
  in_progress: "border-status-in-progress/20 bg-status-in-progress-bg text-status-in-progress",
  waiting_for_info: "border-status-on-hold/20 bg-status-on-hold-bg text-status-on-hold",
  resolved: "border-status-awaiting/20 bg-status-awaiting-bg text-status-awaiting",
  closed: "border-status-completed/20 bg-status-completed-bg text-status-completed",
  completed: "border-status-completed/20 bg-status-completed-bg text-status-completed",
  overdue: "border-status-overdue/20 bg-status-overdue-bg text-status-overdue",
  rejected: "border-status-rejected/20 bg-status-rejected-bg text-status-rejected"
};

export function StatusBadge({ value }: { value?: string | null }) {
  const normalized = value ?? "unset";

  return (
    <span className={cn(
      "inline-flex rounded-sm border px-1.5 py-0.5 text-xs font-medium leading-4",
      ticketStatusStyles[normalized] ?? "border-border bg-page text-muted"
    )}>
      {titleCase(normalized)}
    </span>
  );
}

export function PriorityBadge({ value }: { value?: string | null }) {
  const normalized = value ?? "unset";
  const palette = normalized in PRIORITY_COLORS ? PRIORITY_COLORS[normalized as keyof typeof PRIORITY_COLORS] : null;

  return (
    <span style={palette ? {
      color: palette.foreground,
      backgroundColor: palette.background,
      borderColor: `color-mix(in srgb, ${palette.foreground} 20%, transparent)`
    } : undefined} className={cn("inline-flex rounded-sm border px-1.5 py-0.5 text-xs font-medium leading-4", !palette && "border-border bg-page text-muted")}>
      {titleCase(normalized)}
    </span>
  );
}

import type { Ticket } from "@/lib/types";

export type RequesterTicketFilter = "all" | "in-progress" | "awaiting-confirmation" | "completed" | "rejected";

const inProgressStatuses = new Set(["open", "under_review", "assigned", "in_progress"]);

const recentStatusPresentation: Record<string, { label: string; className: string }> = {
  open: { label: "Open", className: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20" },
  under_review: { label: "Under review", className: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20" },
  assigned: { label: "Assigned", className: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20" },
  in_progress: { label: "In progress", className: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20" },
  waiting_for_info: { label: "Awaiting your reply", className: "bg-status-on-hold-bg text-status-on-hold ring-status-on-hold/20" },
  resolved: { label: "Awaiting confirmation", className: "bg-status-awaiting-bg text-status-awaiting ring-status-awaiting/20" },
  closed: { label: "Completed", className: "bg-status-completed-bg text-status-completed ring-status-completed/20" },
  rejected: { label: "Rejected", className: "bg-rose-50 text-rose-800 ring-rose-200" }
};

export function getRequesterRecentStatusPresentation(status: string) {
  return recentStatusPresentation[status] ?? {
    label: status.split("_").map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join(" "),
    className: "bg-slate-100 text-slate-800 ring-slate-300"
  };
}

export function formatRequesterOverdueBadgeLabel(deadlineLabel: string) {
  const match = deadlineLabel.match(/^Overdue by (\d+) business days?$/);
  return match ? `Overdue ${match[1]}d` : "Overdue";
}

export function getRequesterTicketCounts(tickets: Ticket[]) {
  return {
    all: tickets.length,
    inProgress: tickets.filter((ticket) => inProgressStatuses.has(ticket.status)).length,
    awaitingConfirmation: tickets.filter((ticket) => ticket.status === "resolved").length,
    completed: tickets.filter((ticket) => ticket.status === "closed").length,
    rejected: tickets.filter((ticket) => ticket.status === "rejected").length
  };
}

export function filterRequesterTickets(tickets: Ticket[], filter: RequesterTicketFilter) {
  if (filter === "all") return tickets;
  if (filter === "in-progress") return tickets.filter((ticket) => inProgressStatuses.has(ticket.status));
  if (filter === "awaiting-confirmation") return tickets.filter((ticket) => ticket.status === "resolved");
  if (filter === "completed") return tickets.filter((ticket) => ticket.status === "closed");
  return tickets.filter((ticket) => ticket.status === "rejected");
}

export function sortRequesterTicketsByUpdated(tickets: Ticket[]) {
  const timestamp = (ticket: Ticket) => {
    const updatedAt = Date.parse(ticket.updated_at ?? "");
    if (Number.isFinite(updatedAt)) return updatedAt;
    const createdAt = Date.parse(ticket.created_at ?? "");
    return Number.isFinite(createdAt) ? createdAt : 0;
  };
  return [...tickets].sort((left, right) => timestamp(right) - timestamp(left));
}

export function formatElapsedSince(value: string | null | undefined, now = Date.now()) {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(timestamp)) return "recently";
  const days = Math.max(0, Math.floor((now - timestamp) / 86_400_000));
  if (days === 0) return "today";
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

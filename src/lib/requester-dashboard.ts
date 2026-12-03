import type { Ticket } from "@/lib/types";

export type RequesterTicketFilter = "all" | "in-progress" | "awaiting-confirmation" | "completed" | "rejected";

const inProgressStatuses = new Set(["open", "under_review", "assigned", "in_progress"]);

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

export function formatElapsedSince(value: string | null | undefined, now = Date.now()) {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(timestamp)) return "recently";
  const days = Math.max(0, Math.floor((now - timestamp) / 86_400_000));
  if (days === 0) return "today";
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

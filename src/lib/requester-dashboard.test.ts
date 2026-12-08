import { describe, expect, it } from "vitest";
import {
  filterRequesterTickets,
  formatRequesterOverdueBadgeLabel,
  getRequesterRecentStatusPresentation,
  getRequesterTicketCounts,
  sortRequesterTicketsByUpdated
} from "./requester-dashboard";
import type { Ticket } from "./types";

const tickets = ["open", "in_progress", "waiting_for_info", "resolved", "closed", "rejected"].map((status, index) => ({
  id: index + 1, title: `Ticket ${index + 1}`, status, priority: "medium"
}) as Ticket);

describe("requester dashboard counts and filters", () => {
  it("separates work, requester review, completed, and rejected tickets", () => {
    expect(getRequesterTicketCounts(tickets)).toEqual({ all: 6, inProgress: 2, awaitingConfirmation: 1, completed: 1, rejected: 1 });
  });

  it("filters the request list using the selected stat card", () => {
    expect(filterRequesterTickets(tickets, "awaiting-confirmation").map((ticket) => ticket.status)).toEqual(["resolved"]);
    expect(filterRequesterTickets(tickets, "in-progress").map((ticket) => ticket.status)).toEqual(["open", "in_progress"]);
    expect(filterRequesterTickets(tickets, "all")).toHaveLength(6);
  });

  it("sorts recent requests by last update and falls back to creation time", () => {
    const updatedTickets = [
      { ...tickets[0], created_at: "2026-01-03T00:00:00Z", updated_at: "2026-01-04T00:00:00Z" },
      { ...tickets[1], created_at: "2026-01-02T00:00:00Z", updated_at: null },
      { ...tickets[2], created_at: "2026-01-05T00:00:00Z", updated_at: "invalid" }
    ];

    expect(sortRequesterTicketsByUpdated(updatedTickets).map((ticket) => ticket.id)).toEqual([3, 1, 2]);
  });
});

describe("recent request status presentation", () => {
  it("uses truthful labels and consistent colors for the underlying status", () => {
    expect(getRequesterRecentStatusPresentation("in_progress")).toEqual({
      label: "In progress",
      className: "bg-status-in-progress-bg text-status-in-progress ring-status-in-progress/20"
    });
    expect(getRequesterRecentStatusPresentation("under_review").label).toBe("Under review");
    expect(getRequesterRecentStatusPresentation("under_review").className).toContain("status-in-progress");
    expect(getRequesterRecentStatusPresentation("resolved").label).toBe("Awaiting confirmation");
    expect(getRequesterRecentStatusPresentation("resolved").className).toContain("status-awaiting");
    expect(getRequesterRecentStatusPresentation("closed").className).toContain("status-completed");
  });

  it("formats overdue badges from the exact business-day label", () => {
    expect(formatRequesterOverdueBadgeLabel("Overdue by 12 business days")).toBe("Overdue 12d");
    expect(formatRequesterOverdueBadgeLabel("Overdue by 1 business day")).toBe("Overdue 1d");
  });
});

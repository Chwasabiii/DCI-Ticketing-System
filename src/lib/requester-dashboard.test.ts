import { describe, expect, it } from "vitest";
import { filterRequesterTickets, getRequesterTicketCounts } from "./requester-dashboard";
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
});

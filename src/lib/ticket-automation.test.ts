import { describe, expect, it } from "vitest";
import { availabilityForWorkload, calculateTicketKpis, chooseReassignmentAgent, findRepeatTicket, groupTicketKpisByRequesterDepartment, makeOverdueReassignmentDecision } from "./ticket-automation";
import type { Ticket } from "./types";

describe("ticket automation rules", () => {
  it("marks agents busy at capacity and preserves offline/leave states", () => {
    expect(availabilityForWorkload("available", 3, 3)).toBe("busy");
    expect(availabilityForWorkload("offline", 0, 3)).toBe("offline");
    expect(availabilityForWorkload("on_leave", 5, 3)).toBe("on_leave");
    expect(availabilityForWorkload("busy", 0, 3)).toBe("available");
  });

  it("chooses the available same-team agent with the smallest workload", () => {
    expect(chooseReassignmentAgent([
      { id: "current", status: "available", openTickets: 0, teamId: 1 },
      { id: "busy", status: "busy", openTickets: 0, teamId: 1 },
      { id: "other-team", status: "available", openTickets: 0, teamId: 2 },
      { id: "next", status: "available", openTickets: 2, teamId: 1 },
      { id: "best", status: "available", openTickets: 1, teamId: 1 }
    ], "current", 1)).toBe("best");
  });

  it("keeps overdue tickets flagged when no agent is available and avoids repeated handoffs", () => {
    const ticket = { status: "in_progress", dueAt: "2026-01-01T00:00:00Z", hasPriorReassignment: false };
    expect(makeOverdueReassignmentDecision(ticket, [], "current", 1, Date.parse("2026-01-02"))).toEqual({ overdue: true, agentId: null });
    expect(makeOverdueReassignmentDecision({ ...ticket, hasPriorReassignment: true }, [
      { id: "next", status: "available", openTickets: 0, teamId: 1 }
    ], "current", 1, Date.parse("2026-01-02"))).toEqual({ overdue: true, agentId: null });
    expect(makeOverdueReassignmentDecision({ ...ticket, status: "resolved" }, [], null, 1, Date.parse("2026-01-02"))).toEqual({ overdue: false, agentId: null });
  });

  it("matches resolved repeats by requester and category or asset", () => {
    const previous = { id: 5, requester_id: "user", status: "resolved", title: "Device", priority: "low", service_category: "hardware", asset_id: 22, resolved_at: "2026-01-02" } as Ticket;
    expect(findRepeatTicket([previous], "user", "hardware", null)?.id).toBe(5);
    expect(findRepeatTicket([previous], "other", "hardware", 22)?.id).toBe(5);
    expect(findRepeatTicket([previous], "other", "hardware", null)).toBeNull();
  });

  it("prioritizes the same asset before falling back to category and similar title", () => {
    const sameAsset = { id: 6, requester_id: "user", status: "resolved", title: "Printer offline", priority: "low", service_category: "other_services", asset_id: 22, resolved_at: "2026-01-01" } as Ticket;
    const categoryFallback = { id: 7, requester_id: "user", status: "closed", title: "Printer offline again", priority: "low", service_category: "hardware", asset_id: 23, resolved_at: "2026-01-03" } as Ticket;
    expect(findRepeatTicket([categoryFallback, sameAsset], "user", "hardware", 22, "Printer offline")?.id).toBe(6);
    expect(findRepeatTicket([categoryFallback], "user", "hardware", 22, "Printer offline")?.id).toBe(7);
    expect(findRepeatTicket([categoryFallback], "user", "software", null, "Printer offline")).toBeNull();
  });

  it("calculates first response, resolution, SLA, repeats, backlog, and handled totals", () => {
    const kpis = calculateTicketKpis([
      { status: "resolved", priority: "low", assigned_to: "agent", created_at: "2026-01-01T00:00:00Z", first_response_at: "2026-01-01T01:00:00Z", resolved_at: "2026-01-01T03:00:00Z", due_date: "2026-01-02T00:00:00Z", reopened_at: null },
      { status: "open", priority: "high", assigned_to: "agent", created_at: "2026-01-01T00:00:00Z", first_response_at: null, resolved_at: null, due_date: "2026-01-01T00:00:00Z", reopened_at: "2026-01-01T02:00:00Z" }
    ]);
    expect(kpis.firstResponseHours).toBe(1);
    expect(kpis.averageResolutionHours).toBe(3);
    expect(kpis.slaComplianceRate).toBe(1);
    expect(kpis.reopenRate).toBe(0.5);
    expect(kpis.backlog).toBe(1);
    expect(kpis.handledPerAgent.agent).toBe(2);
  });

  it("groups ticket counts, resolution time, SLA, and referenced assets by requester department", () => {
    const departments = new Map([[4, "Accounting"], [5, "Human Resources"]]);
    const rows = groupTicketKpisByRequesterDepartment([
      { status: "resolved", priority: "low", assigned_to: "agent", created_at: "2026-01-01T00:00:00Z", first_response_at: "2026-01-01T01:00:00Z", resolved_at: "2026-01-01T03:00:00Z", due_date: "2026-01-02T00:00:00Z", reopened_at: null, requester_department_id: 4, asset_id: 22, asset: [{ property_number: "P-22", asset_type: "pc" }] },
      { status: "resolved", priority: "low", assigned_to: "agent", created_at: "2026-01-02T00:00:00Z", first_response_at: "2026-01-02T01:00:00Z", resolved_at: "2026-01-02T05:00:00Z", due_date: "2026-01-02T04:00:00Z", reopened_at: null, requester_department_id: 4, asset_id: 22, asset: [{ property_number: "P-22", asset_type: "pc" }] },
      { status: "resolved", priority: "low", assigned_to: "agent", created_at: "2026-01-03T00:00:00Z", first_response_at: "2026-01-03T01:00:00Z", resolved_at: "2026-01-03T02:00:00Z", due_date: "2026-01-04T00:00:00Z", reopened_at: null, requester_department_id: 5, asset_id: null }
    ], departments, [], Date.parse("2026-01-05T00:00:00Z"));
    expect(rows[0]).toMatchObject({ departmentId: 4, departmentName: "Accounting", ticketCount: 2, averageResolutionHours: 4, slaComplianceRate: 0.5, assetReferences: ["P-22"] });
    expect(rows[1]).toMatchObject({ departmentId: 5, departmentName: "Human Resources", ticketCount: 1, averageResolutionHours: 2, slaComplianceRate: 1, assetReferences: [] });
  });
});

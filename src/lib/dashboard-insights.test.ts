import { describe, expect, it } from "vitest";
import type { Asset, Ticket } from "./types";
import { getDashboardAlert, groupRecurringIssues, percentChange, rankAttentionTickets, rankProblemAssets } from "./dashboard-insights";

function attention(id: number, values: Partial<Ticket> & { isOverdue?: boolean; deadlineAt?: number | null } = {}) {
  return {
    id,
    title: `Ticket ${id}`,
    status: "open",
    priority: "low",
    isOverdue: false,
    deadlineAt: null,
    ...values
  } as Ticket & { isOverdue: boolean; deadlineAt: number | null };
}

describe("dashboard insights", () => {
  it("selects the most severe actionable alert and hides an empty alert strip", () => {
    expect(getDashboardAlert({ overdue: 2, unassigned: 4, availableAgents: 0, openTickets: 6 })).toMatchObject({ kind: "overdue", view: "overdue" });
    expect(getDashboardAlert({ overdue: 0, unassigned: 0, availableAgents: 0, openTickets: 3 })?.kind).toBe("no-agents");
    expect(getDashboardAlert({ overdue: 0, unassigned: 2, availableAgents: 1, openTickets: 3 })?.kind).toBe("unassigned");
    expect(getDashboardAlert({ overdue: 0, unassigned: 0, availableAgents: 0, openTickets: 0 })).toBeNull();
  });

  it("ranks overdue, priority, unassigned, and closest deadline in that order", () => {
    const tickets = [
      attention(1, { priority: "urgent", isOverdue: false, deadlineAt: 10, assigned_to: "agent" }),
      attention(2, { priority: "low", isOverdue: true, deadlineAt: 1, assigned_to: "agent" }),
      attention(3, { priority: "high", isOverdue: false, deadlineAt: 10, assigned_to: "agent" }),
      attention(4, { priority: "high", isOverdue: false, deadlineAt: 10 }),
      attention(5, { priority: "high", isOverdue: false, deadlineAt: 5 })
    ];
    expect(rankAttentionTickets(tickets).map((ticket) => ticket.id)).toEqual([2, 1, 5, 4, 3]);
  });

  it("calculates KPI percent change against the previous equal period", () => {
    expect(percentChange(75, 60)).toBe(25);
    expect(percentChange(60, 75)).toBe(-20);
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(2, 0)).toBeNull();
  });

  it("groups repeated issues by category and asset and flags the configured threshold", () => {
    const assets = [{ id: 9, property_number: "DCI-009" } as Asset];
    const tickets = [
      { id: 1, status: "open", repeat_count: 2, service_category: "hardware", asset_id: 9 },
      { id: 2, status: "open", recurring_problem: true, repeat_count: 1, service_category: "hardware", asset_id: 9 },
      { id: 3, status: "open", repeat_count: 0, service_category: "software" }
    ] as Ticket[];
    const groups = groupRecurringIssues(tickets, assets, 3);
    expect(groups).toHaveLength(2);
    expect(groups.find((group) => group.key === "category:hardware")).toMatchObject({ ticketCount: 2, repeatCount: 3, needsPermanentFix: true });
    expect(groups.find((group) => group.key === "asset:9")?.label).toBe("DCI-009");
  });

  it("lists only recurring assets and includes their age from purchase date", () => {
    const assets = [{ id: 9, property_number: "DCI-009", date_purchased: "2025-01-01" } as Asset];
    const tickets = [
      { id: 1, asset_id: 9, repeat_count: 2, recurring_problem: false },
      { id: 2, asset_id: 9, repeat_count: 3, recurring_problem: true },
      { id: 3, asset_id: 10, repeat_count: 0, recurring_problem: false }
    ] as Ticket[];
    expect(rankProblemAssets(tickets, assets, Date.parse("2026-01-01T00:00:00Z"), 5, 3))
      .toMatchObject([{ asset: { id: 9 }, ticketCount: 1, ageDays: 365 }]);
  });
});

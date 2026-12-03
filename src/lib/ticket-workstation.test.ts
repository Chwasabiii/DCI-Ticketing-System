import { describe, expect, it } from "vitest";
import { buildTicketRequesterSnapshot, getInitialRequesterAsset } from "./ticket-workstation";
import type { Asset } from "./types";

const assets = [
  { id: 8, status: "active", assigned_to: "requester", cubicle_or_location: "A-12" },
  { id: 9, status: "active", assigned_to: null, cubicle_or_location: "Shared room" },
  { id: 10, status: "retired", assigned_to: "requester", cubicle_or_location: "B-4" },
  { id: 11, status: "active", assigned_to: "someone-else", cubicle_or_location: "C-8" }
] as Asset[];

describe("requester workstation ticket defaults", () => {
  it("prefers an eligible requested asset, then falls back to the assigned active asset", () => {
    expect(getInitialRequesterAsset(assets, "requester", "9")?.id).toBe(9);
    expect(getInitialRequesterAsset(assets, "requester", "11")?.id).toBe(8);
    expect(getInitialRequesterAsset(assets, "requester")?.id).toBe(8);
  });

  it("snapshots the requester department and uses the edited location before the asset location", () => {
    expect(buildTicketRequesterSnapshot(4, "  Building A, cubicle 12 ", "A-12"))
      .toEqual({ requester_department_id: 4, location_snapshot: "Building A, cubicle 12" });
    expect(buildTicketRequesterSnapshot(4, "", "A-12"))
      .toEqual({ requester_department_id: 4, location_snapshot: "A-12" });
  });
});

import { describe, expect, it } from "vitest";
import { getSectionTheme } from "./section-theme";

describe("section theme routing", () => {
  it("uses the matching section theme for route prefixes", () => {
    expect(getSectionTheme("/it-support", "cost-control")).toBe("it-support");
    expect(getSectionTheme("/cost-control/requests", "it-support")).toBe("cost-control");
  });

  it("uses the supplied fallback outside section routes without matching similar prefixes", () => {
    expect(getSectionTheme("/dashboard", "cost-control")).toBe("cost-control");
    expect(getSectionTheme("/cost-controller", "it-support")).toBe("it-support");
  });

  it("uses the requester theme outside service-team routes", () => {
    expect(getSectionTheme("/dashboard", "it-support", "requester")).toBe("requester");
    expect(getSectionTheme("/tickets", "it-support", "requester")).toBe("requester");
  });

  it("keeps explicit service-team routes ahead of the requester fallback", () => {
    expect(getSectionTheme("/cost-control", "it-support", "requester")).toBe("cost-control");
    expect(getSectionTheme("/it-support", "cost-control", "requester")).toBe("it-support");
  });
});

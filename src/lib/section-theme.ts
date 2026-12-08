export type SectionTheme = "requester" | "it-support" | "cost-control";

export function getSectionTheme(
  pathname: string,
  fallbackTheme: SectionTheme,
  dataRole?: "admin" | "support" | "requester"
): SectionTheme {
  if (pathname === "/cost-control" || pathname.startsWith("/cost-control/")) return "cost-control";
  if (pathname === "/it-support" || pathname.startsWith("/it-support/")) return "it-support";
  if (dataRole === "requester") return "requester";
  return fallbackTheme;
}

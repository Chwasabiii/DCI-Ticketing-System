import type { Priority } from "@/lib/types";

// Shared priority palette for badges, lists, and dashboard charts.
export const PRIORITY_COLORS: Record<Priority, { foreground: string; background: string; chart: string }> = {
  low: { foreground: "#15803d", background: "#dcfce7", chart: "#22c55e" },
  medium: { foreground: "#a16207", background: "#fef3c7", chart: "#f59e0b" },
  high: { foreground: "#b91c1c", background: "#fee2e2", chart: "#ef4444" },
  urgent: { foreground: "#991b1b", background: "#fecaca", chart: "#dc2626" }
};

export const REQUESTER_DEPARTMENT_COLORS = {
  foreground: "#1e40af",
  background: "#eff6ff"
};

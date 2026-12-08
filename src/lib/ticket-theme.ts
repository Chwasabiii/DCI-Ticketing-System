import type { Priority } from "@/lib/types";

// Shared priority palette for badges, lists, and dashboard charts.
export const PRIORITY_COLORS: Record<Priority, { foreground: string; background: string; chart: string }> = {
  low: { foreground: "var(--color-priority-low-foreground)", background: "var(--color-priority-low-background)", chart: "var(--color-priority-low-chart)" },
  medium: { foreground: "var(--color-priority-medium-foreground)", background: "var(--color-priority-medium-background)", chart: "var(--color-priority-medium-chart)" },
  high: { foreground: "var(--color-priority-high-foreground)", background: "var(--color-priority-high-background)", chart: "var(--color-priority-high-chart)" },
  urgent: { foreground: "var(--color-priority-urgent-foreground)", background: "var(--color-priority-urgent-background)", chart: "var(--color-priority-urgent-chart)" }
};

export const REQUESTER_DEPARTMENT_COLORS = {
  foreground: "var(--color-requester-department-foreground)",
  background: "var(--color-requester-department-background)"
};

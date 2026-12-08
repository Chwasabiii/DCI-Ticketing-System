import Link from "next/link";
import { ChevronRight, Headset, ShieldCheck, UserRound } from "lucide-react";
import type { ReactNode } from "react";

type DashboardRole = "admin" | "support" | "requester";

const roleIcons = {
  admin: ShieldCheck,
  support: Headset,
  requester: UserRound
} satisfies Record<DashboardRole, typeof ShieldCheck>;

export function DashboardRoleHeader({
  role,
  roleLabel,
  title,
  subtitle,
  contextLabel,
  action,
  compact = false,
  hideRoleBadge = false,
  normalCaseTitle = false
}: {
  role: DashboardRole;
  roleLabel: string;
  title: string;
  subtitle: string;
  contextLabel?: string;
  action?: ReactNode;
  compact?: boolean;
  hideRoleBadge?: boolean;
  normalCaseTitle?: boolean;
}) {
  const Icon = roleIcons[role];

  return (
    <header data-role={role} className={`dashboard-role-header overflow-hidden rounded-2xl ${compact ? "px-5 py-4 sm:px-7 sm:py-4" : "px-5 py-5 sm:px-7 sm:py-7"}`}>
      <div className={`flex flex-col ${compact ? "gap-3" : "gap-5"} sm:flex-row sm:items-end sm:justify-between`}>
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className={`dashboard-role-breadcrumb flex items-center gap-1.5 text-xs ${compact ? "mb-2" : "mb-3"}`}>
            <Link href="/dashboard" className="role-title-link rounded-sm focus-ring">Home</Link>
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
            <span aria-current="page" className="dashboard-role-current font-semibold">Dashboard</span>
          </nav>
          {!hideRoleBadge && <span className="dashboard-role-badge inline-flex min-h-8 items-center gap-2 rounded-full px-3 text-xs font-bold tracking-[0.12em]">
            <Icon aria-hidden="true" className="dashboard-role-badge-icon h-4 w-4" />
            {roleLabel}
          </span>}
          {contextLabel && <p className="dashboard-role-subtitle mt-3 text-sm font-medium">{contextLabel}</p>}
          <div className={`${compact ? "mt-1.5" : "mt-3"} flex items-center gap-3`}>
            <span className={`dashboard-role-banner-icon grid shrink-0 place-items-center rounded-xl ${compact ? "h-10 w-10" : "h-12 w-12"}`}>
              <Icon aria-hidden="true" className={compact ? "h-5 w-5" : "h-6 w-6"} />
            </span>
            <h1 className={`dashboard-role-title font-bold leading-tight ${compact ? "text-2xl sm:text-3xl" : "text-3xl sm:text-4xl"} ${normalCaseTitle ? "dashboard-role-title-normal-case" : ""}`}>{title}</h1>
          </div>
          <p className={`dashboard-role-subtitle max-w-2xl text-sm leading-6 ${compact ? "mt-1" : "mt-2"}`}>{subtitle}</p>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </header>
  );
}

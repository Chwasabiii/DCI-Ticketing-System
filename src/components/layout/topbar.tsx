"use client";

import { Calculator, LifeBuoy, Monitor } from "lucide-react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { usePathname } from "next/navigation";
import { NotificationMenu } from "@/components/layout/notification-menu";
import { ProfileMenu } from "@/components/layout/profile-menu";
import { AgentAvailabilityControl } from "@/components/layout/agent-availability-control";
import type { NavItem } from "@/lib/navigation";
import type { EmployeeRole, Notification, Profile } from "@/lib/types";

export function Topbar({
  profile,
  roles,
  items,
  notifications,
  unreadNotificationCount
}: {
  profile: Profile | null;
  roles: EmployeeRole[];
  items: NavItem[];
  notifications: Notification[];
  unreadNotificationCount: number;
}) {
  const pathname = usePathname();
  const currentItem = [...items]
    .sort((left, right) => right.href.length - left.href.length)
    .find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
  const pageTitle = pathname === "/dashboard"
    ? profile?.service_team?.name
    : currentItem?.label;
  const serviceTeamItems = items.filter((item) => item.href === "/it-support" || item.href === "/cost-control");
  const requesterDepartmentUnavailable = profile?.user_side === "client"
    && (!profile.requester_department || profile.requester_department.is_active === false);

  return (
    <header className="role-topbar sticky top-0 z-20 flex min-h-[4.5rem] items-center gap-3 px-4 backdrop-blur sm:gap-5 sm:px-6 lg:px-9">
      {pageTitle && (
        <div className="flex min-w-0 items-center gap-3">
          <span className="role-topbar-icon grid h-9 w-9 shrink-0 place-items-center rounded-xl">
            <LifeBuoy className="h-[18px] w-[18px]" />
          </span>
          <p className="role-topbar-title min-w-0 truncate text-sm font-semibold sm:text-base">{pageTitle}</p>
        </div>
      )}
      {serviceTeamItems.length > 0 && <nav aria-label="Service team pages" className="ml-1 hidden h-[4.5rem] items-stretch gap-1 sm:flex md:ml-3 md:gap-2">
        {serviceTeamItems.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const ServiceIcon = item.href === "/it-support" ? Monitor : Calculator;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`role-topbar-link focus-ring relative inline-flex items-center gap-2 px-3 text-xs font-semibold transition-colors after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:rounded-t-full after:transition-colors ${active ? "role-topbar-link-active" : ""}`}
            >
              <ServiceIcon className={`h-4 w-4 ${active ? "role-topbar-link-icon-active" : "role-topbar-link-icon"}`} />
              {item.label}
            </Link>
          );
        })}
      </nav>}
      <div className="ml-auto flex items-center gap-2">
        <AgentAvailabilityControl enabled={profile?.user_side === "employee"} userId={profile?.id ?? ""} />
        {profile?.user_side === "client" && (requesterDepartmentUnavailable
          ? <button type="button" disabled title="Set your requester department in Settings before creating a ticket." aria-label="New ticket unavailable: requester department required" className="role-topbar-action inline-flex min-h-10 cursor-not-allowed items-center gap-2 rounded-xl px-3.5 text-xs font-bold opacity-60 shadow-button"><Plus className="h-4 w-4" /><span className="hidden sm:inline">New ticket</span><span className="sr-only">Set your requester department in Settings before creating a ticket.</span></button>
          : <Link href="/tickets/new" aria-label="Create a new ticket" className="role-topbar-action focus-ring inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 text-xs font-bold shadow-button transition-all hover:-translate-y-0.5 hover:shadow-button-hover active:translate-y-0"><Plus className="h-4 w-4" /><span className="hidden sm:inline">New ticket</span></Link>)}
        <NotificationMenu notifications={notifications} unreadCount={unreadNotificationCount} userId={profile?.id ?? ""} />
        <ProfileMenu profile={profile} roles={roles} />
      </div>
    </header>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  Bell,
  Calculator,
  Clock3,
  Computer,
  CircleHelp,
  FileBarChart,
  Gauge,
  Home,
  Inbox,
  Shield,
  Ticket,
  Users,
  Workflow
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { isNavItemActive, type NavIcon, type NavItem } from "@/lib/navigation";
import type { UserSide } from "@/lib/types";

const icons: Record<NavIcon, typeof Home> = {
  "bar-chart": BarChart3,
  bell: Bell,
  book: BookOpen,
  calculator: Calculator,
  clock: Clock3,
  computer: Computer,
  "file-chart": FileBarChart,
  gauge: Gauge,
  home: Home,
  help: CircleHelp,
  inbox: Inbox,
  shield: Shield,
  ticket: Ticket,
  users: Users,
  workflow: Workflow
};

export function Sidebar({ items, userSide }: { items: NavItem[]; userSide: UserSide }) {
  const pathname = usePathname();
  const [focused, setFocused] = useState(false);
  const expanded = focused;
  const dataRole = userSide === "admin" ? "admin" : userSide === "client" ? "requester" : "support";

  return (
    <aside
      aria-label="Primary navigation"
      data-role={dataRole}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
      className={cn(
        "role-sidebar group/sidebar hidden overflow-hidden md:sticky md:top-0 md:flex md:h-screen md:w-[5.25rem] md:flex-col md:transition-[width] md:duration-[360ms] md:ease-[cubic-bezier(0.22,1,0.36,1)] md:hover:w-[17rem] md:focus-within:w-[17rem] motion-reduce:md:transition-none"
      )}
    >
      <div
        className={cn(
          "flex h-[4.5rem] shrink-0 items-center transition-[gap,padding] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          expanded
            ? "gap-3 px-5"
            : "justify-center gap-0 px-3 md:group-hover/sidebar:justify-start md:group-hover/sidebar:gap-3 md:group-hover/sidebar:px-5 md:group-focus-within/sidebar:justify-start md:group-focus-within/sidebar:gap-3 md:group-focus-within/sidebar:px-5"
        )}
      >
        <Link
          href="/dashboard"
          aria-label="Go to dashboard"
          title="Dashboard"
          className="role-sidebar-mark focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-xl text-sm font-black tracking-tight shadow-sm"
        >
          DCI
        </Link>
        <div
          aria-hidden={!expanded}
          className={cn(
            "overflow-hidden whitespace-nowrap transition-[max-width,transform] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            expanded ? "max-w-40 translate-x-0" : "max-w-0 translate-x-1 md:group-hover/sidebar:max-w-40 md:group-hover/sidebar:translate-x-0 md:group-focus-within/sidebar:max-w-40 md:group-focus-within/sidebar:translate-x-0"
          )}
        >
          <div className={cn("transition-opacity motion-reduce:transition-none", expanded ? "delay-75 duration-200 opacity-100" : "duration-100 opacity-0 md:group-hover/sidebar:opacity-100 md:group-focus-within/sidebar:opacity-100")}>
            <p className="text-sm font-bold tracking-tight">PMSG Desk</p>
            <p className="role-sidebar-muted mt-0.5 text-[11px] font-medium uppercase tracking-[0.12em]">Support center</p>
          </div>
        </div>
      </div>
      <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-5">
        <p
          aria-hidden={!expanded}
          className={cn(
            "role-sidebar-muted overflow-hidden whitespace-nowrap px-3 text-[10px] font-bold uppercase tracking-[0.16em] transition-[max-height,margin] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            expanded ? "mb-3 max-h-5" : "mb-0 max-h-0 md:group-hover/sidebar:mb-3 md:group-hover/sidebar:max-h-5 md:group-focus-within/sidebar:mb-3 md:group-focus-within/sidebar:max-h-5"
          )}
        >
          <span className={cn("inline-block transition-opacity motion-reduce:transition-none", expanded ? "delay-75 duration-200 opacity-100" : "duration-100 opacity-0 md:group-hover/sidebar:opacity-100 md:group-focus-within/sidebar:opacity-100")}>
            Workspace
          </span>
        </p>
        {items.filter((item) => item.href !== "/it-support" && item.href !== "/cost-control").map((item) => {
          const Icon = icons[item.icon];
          const active = isNavItemActive(pathname, item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              aria-label={item.label}
              className={cn(
                "role-sidebar-link group relative flex min-h-11 items-center rounded-xl text-[13px] font-semibold transition-[gap,padding,background-color,color,box-shadow,transform] duration-[200ms] ease-out motion-reduce:transition-none",
                expanded
                  ? "gap-3 px-3"
                  : "justify-center gap-0 px-0 md:group-hover/sidebar:justify-start md:group-hover/sidebar:gap-3 md:group-hover/sidebar:px-3 md:group-focus-within/sidebar:justify-start md:group-focus-within/sidebar:gap-3 md:group-focus-within/sidebar:px-3",
                item.href === "/tickets/new" && "role-sidebar-primary mt-2 min-h-12",
                item.href === "/tickets/new" && expanded && "mb-4",
                active && item.href === "/tickets/new" && "ring-2 ring-dci-gold-soft/80",
                active && item.href !== "/tickets/new" && "role-sidebar-active"
              )}
              title={item.label}
            >
              <Icon className={cn("h-[18px] w-[18px] shrink-0", active && item.href !== "/tickets/new" && "role-sidebar-active-icon")} />
              <span
                aria-hidden={!expanded}
                className={cn(
                  "overflow-hidden whitespace-nowrap transition-[max-width,transform] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                  expanded ? "max-w-44 translate-x-0" : "max-w-0 translate-x-1 md:group-hover/sidebar:max-w-44 md:group-hover/sidebar:translate-x-0 md:group-focus-within/sidebar:max-w-44 md:group-focus-within/sidebar:translate-x-0"
                )}
              >
                <span className={cn("inline-block transition-opacity motion-reduce:transition-none", expanded ? "delay-75 duration-200 opacity-100" : "duration-100 opacity-0 md:group-hover/sidebar:opacity-100 md:group-focus-within/sidebar:opacity-100")}>
                  {item.label}
                </span>
              </span>
              <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-full z-50 mt-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-white shadow-lg group-hover:block group-focus-visible:block">
                {item.label}
              </span>
            </Link>
          );
        })}
      </nav>
      {userSide === "client" && (
        <div
          aria-hidden={!expanded}
          className={cn(
            "role-sidebar-panel mx-3 overflow-hidden rounded-xl transition-[max-height,margin,padding] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            expanded ? "mb-3 max-h-40 p-3.5" : "mb-0 max-h-0 p-0 md:group-hover/sidebar:mb-3 md:group-hover/sidebar:max-h-40 md:group-hover/sidebar:p-3.5 md:group-focus-within/sidebar:mb-3 md:group-focus-within/sidebar:max-h-40 md:group-focus-within/sidebar:p-3.5"
          )}
        >
          <div className={cn("transition-opacity motion-reduce:transition-none", expanded ? "delay-75 duration-200 opacity-100" : "duration-100 opacity-0 md:group-hover/sidebar:opacity-100 md:group-focus-within/sidebar:opacity-100")}>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <CircleHelp className="role-sidebar-accent h-4 w-4" />
              Need a hand?
            </div>
            <p className="role-sidebar-muted mt-1 text-xs leading-5">Find answers in the support guide.</p>
            <Link href="/faqs" className="role-sidebar-accent mt-2 inline-flex text-xs font-bold hover:underline">
              Browse FAQs
            </Link>
          </div>
        </div>
      )}
    </aside>
  );
}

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
  FileBarChart,
  Gauge,
  Home,
  Inbox,
  Shield,
  CircleHelp,
  Ticket,
  Users,
  Workflow
} from "lucide-react";
import { isNavItemActive, type NavIcon, type NavItem } from "@/lib/navigation";
import type { UserSide } from "@/lib/types";
import { useEffect, useState } from "react";
import { MoreHorizontal, X } from "lucide-react";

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

export function MobileNav({ items, userSide }: { items: NavItem[]; userSide: UserSide }) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const dataRole = userSide === "admin" ? "admin" : userSide === "client" ? "requester" : "support";
  const primaryPaths = items.some((item) => item.href === "/it-support")
    ? ["/it-support", "/cost-control", "/dashboard", "/tickets"]
    : ["/dashboard", "/inbox", "/tickets/new", "/tickets"];
  const primary = primaryPaths.map((path) => items.find((item) => item.href === path)).filter((item): item is NavItem => Boolean(item)).slice(0, 4);
  const secondary = items.filter((item) => !primary.includes(item));

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setMoreOpen(false); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [moreOpen]);

  return (
    <>
    {moreOpen && secondary.length > 0 && <div className="role-mobile-more-backdrop fixed inset-0 z-30 md:hidden" onMouseDown={(event) => { if (event.target === event.currentTarget) setMoreOpen(false); }}>
      <nav id="mobile-more-menu" data-role={dataRole} aria-label="More navigation" className="role-mobile-more animate-modal-in absolute inset-x-3 bottom-20 max-h-[70vh] overflow-y-auto rounded-2xl border p-2 shadow-2xl">
        <p className="role-mobile-more-heading px-3 py-2 text-xs font-bold uppercase tracking-wider">More pages</p>
        {secondary.map((item) => { const Icon = icons[item.icon]; const active = isNavItemActive(pathname, item.href); return <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} onClick={() => setMoreOpen(false)} className={`focus-ring flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-semibold ${active ? "role-sidebar-active" : "role-mobile-more-link"}`}><Icon className="h-4 w-4" />{item.label}</Link>; })}
      </nav>
    </div>}
    <nav data-role={dataRole} aria-label="Mobile navigation" className="role-mobile-nav fixed inset-x-0 bottom-0 z-20 border-t px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 shadow-mobile-nav backdrop-blur md:hidden">
      <div className="flex gap-1">
      {primary.map((item) => {
        const Icon = icons[item.icon];
        const active = isNavItemActive(pathname, item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`focus-ring flex min-h-14 min-w-[4.5rem] flex-1 flex-col items-center justify-center gap-1 rounded-xl px-2 text-[10px] font-semibold transition-colors ${
              active ? "role-mobile-nav-active" : "role-mobile-nav-link"
            }`}
          >
            <Icon className="h-5 w-5" />
            <span className="max-w-full truncate">{item.label === "Open a Ticket" ? "Open ticket" : item.label}</span>
          </Link>
        );
      })}
      {secondary.length > 0 && <button type="button" aria-expanded={moreOpen} aria-controls="mobile-more-menu" onClick={() => setMoreOpen((open) => !open)} className={`focus-ring flex min-h-14 min-w-[4.5rem] flex-1 flex-col items-center justify-center gap-1 rounded-xl px-2 text-[10px] font-semibold transition-colors ${moreOpen || secondary.some((item) => isNavItemActive(pathname, item.href)) ? "role-mobile-nav-active" : "role-mobile-nav-link"}`}><span className="grid h-5 place-items-center">{moreOpen ? <X className="h-5 w-5" /> : <MoreHorizontal className="h-5 w-5" />}</span><span>More</span></button>}
      </div>
    </nav>
    </>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { Lightbulb, X } from "lucide-react";
import type { EmployeeRole, UserSide } from "@/lib/types";

export function OnboardingTips({ userId, side, roles, dismissed }: { userId: string; side: UserSide; roles: EmployeeRole[]; dismissed: boolean }) {
  const [visible, setVisible] = useState(!dismissed);
  const cookieName = `pmsg_onboarding_dismissed_${userId}`;
  const tips = side === "client"
    ? [{ href: "/tickets/new", label: "Submit a request" }, { href: "/tickets", label: "Track your tickets" }, { href: "/faqs", label: "Browse help articles" }]
    : side === "admin"
      ? [{ href: "/inbox", label: "Review tickets in the inbox" }, { href: "/admin/users", label: "Invite and manage users" }, { href: "/admin/sla", label: "Configure SLA targets" }]
      : [{ href: "/inbox", label: "Work from the inbox" }, ...(roles.includes("Manager") ? [{ href: "/reports", label: "Review reports" }] : []), ...(roles.includes("Coordinator") ? [{ href: "/workload", label: "Check team workload" }] : []), { href: "/faqs", label: "Browse support guidance" }];

  if (!visible) return null;
  return <aside aria-label="Getting started tips" className="animate-enter mb-4 rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 to-white p-4 sm:p-5">
    <div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-accent shadow-sm"><Lightbulb className="h-4 w-4" /></span><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-3"><div><h2 className="text-sm font-bold text-navy">Getting started</h2><p className="mt-1 text-xs text-slate-600">A few useful places to begin:</p></div><button type="button" onClick={() => { const secure = window.location.protocol === "https:" ? "; Secure" : ""; document.cookie = `${cookieName}=dismissed; Path=/; Max-Age=31536000; SameSite=Lax${secure}`; setVisible(false); }} aria-label="Dismiss getting started tips" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-white hover:text-slate-700"><X className="h-4 w-4" /></button></div><div className="mt-3 flex flex-wrap gap-2">{tips.map((tip) => <Link key={tip.href} href={tip.href} className="focus-ring rounded-lg border border-blue-100 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:text-accent">{tip.label}</Link>)}</div></div></div>
  </aside>;
}

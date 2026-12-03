"use client";

import { useEffect, useState } from "react";
import { setAgentAvailability } from "@/lib/actions";
import type { AgentAvailabilityStatus } from "@/lib/types";

export function AgentAvailabilityControl({ enabled, userId }: { enabled: boolean; userId: string }) {
  const [status, setStatus] = useState<AgentAvailabilityStatus>("available");
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const ping = () => {
      const form = new FormData();
      void setAgentAvailability(form).then((result) => {
        if (active && "success" in result && result.success && ["available", "busy", "offline", "on_leave"].includes(result.success)) {
          setStatus(result.success as AgentAvailabilityStatus);
        }
      });
    };
    void fetch("/api?resource=agent-availability", { cache: "no-store" })
      .then((response) => response.json())
      .then((payload: { agents?: Array<{ user_id: string; status: AgentAvailabilityStatus }> }) => {
        const own = payload.agents?.find((agent) => agent.user_id === userId);
        if (active && own) setStatus(own.status);
      })
      .catch(() => undefined);
    const interval = window.setInterval(ping, 60_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [enabled, userId]);
  if (!enabled) return null;
  const isOnline = status === "available" || status === "busy";
  return <span aria-label={`Your status is ${isOnline ? "online" : "offline"}`} className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 sm:inline-flex">
    <span aria-hidden="true" className={`h-2 w-2 rounded-full ${isOnline ? "bg-emerald-500" : "bg-slate-400"}`} />
    {isOnline ? "Online" : "Offline"}
  </span>;
}

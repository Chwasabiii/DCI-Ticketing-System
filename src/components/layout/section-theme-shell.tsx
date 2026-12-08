"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { getSectionTheme, type SectionTheme } from "@/lib/section-theme";

export function SectionThemeShell({
  dataRole,
  fallbackTheme,
  children
}: {
  dataRole: "admin" | "support" | "requester";
  fallbackTheme: SectionTheme;
  children: ReactNode;
}) {
  const pathname = usePathname();

  return (
    <div data-role={dataRole} data-theme={getSectionTheme(pathname, fallbackTheme, dataRole)} className="app-shell flex min-h-screen">
      {children}
    </div>
  );
}

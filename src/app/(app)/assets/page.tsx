import { redirect } from "next/navigation";
import { AssetManagement } from "@/components/admin/asset-management";
import { getAssets, getAssignableAssetUsers, getCurrentContext, getRequesterDepartments } from "@/lib/data";

export default async function AssetsPage() {
  const { profile } = await getCurrentContext();
  if (!profile || profile.status !== "active" || profile.user_side === "client") redirect("/dashboard");
  const [assets, users, departments] = await Promise.all([
    getAssets(),
    getAssignableAssetUsers(),
    getRequesterDepartments({ includeInactive: true })
  ]);
  return <div className="mx-auto max-w-7xl space-y-6">
    <header>
      <h1 className="text-3xl font-bold text-navy">Asset management</h1>
      <p className="mt-2 text-sm text-slate-600">Manage hardware, property numbers, locations, and requester assignments.</p>
    </header>
    <AssetManagement
      assets={assets}
      users={users}
      departments={departments}
      maxOpenTickets={10}
      repeatThreshold={3}
      repeatMatchWindowDays={90}
      kpiTargets={{ first_response_hours: 4, average_resolution_hours: 24, sla_compliance_rate: 0.95, overdue_count: 0, repeat_rate: 0.05, tickets_per_agent: 10, backlog_count: 10 }}
      showAutomationSettings={false}
    />
  </div>;
}

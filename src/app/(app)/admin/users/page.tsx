import { redirect } from "next/navigation";
import { InviteUserForm } from "@/components/admin/invite-user-form";
import { UserManagement } from "@/components/admin/user-management";
import { getAssignableRoles, getCurrentContext, getManagedProfiles, getRequesterDepartments, getServiceTeams } from "@/lib/data";
import { AssetManagement } from "@/components/admin/asset-management";
import { getAssets } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { RequesterDepartmentManagement } from "@/components/admin/requester-department-management";

export default async function UsersPage() {
  const { profile } = await getCurrentContext();
  if (profile?.user_side !== "admin" || profile.status !== "active") redirect("/dashboard");
  const [users, roles, teams, assets, departments, supabase] = await Promise.all([
    getManagedProfiles(),
    getAssignableRoles(),
    getServiceTeams(),
    getAssets(),
    getRequesterDepartments({ includeInactive: true }),
    createClient()
  ]);
  const { data: config } = await supabase.from("ticket_automation_config").select("max_open_tickets,repeat_threshold,repeat_match_window_days").eq("id", true).maybeSingle();
  const { data: kpiTargets } = await supabase.from("ticket_kpi_targets").select("first_response_hours,average_resolution_hours,sla_compliance_rate,overdue_count,repeat_rate,tickets_per_agent,backlog_count").eq("id", true).maybeSingle();

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header>
        <h1 className="text-3xl font-bold text-navy">User Management</h1>
        <p className="mt-2 text-sm text-slate-600">Invite end users and service providers, then assign providers to a service team.</p>
      </header>
      <InviteUserForm roles={roles} teams={teams} departments={departments.filter((department) => department.is_active)} />
      <UserManagement users={users} roles={roles} teams={teams} departments={departments} currentUserId={profile.id} />
      <RequesterDepartmentManagement departments={departments} />
      <AssetManagement assets={assets} users={users} departments={departments} maxOpenTickets={config?.max_open_tickets ?? 10} repeatThreshold={config?.repeat_threshold ?? 3} repeatMatchWindowDays={config?.repeat_match_window_days ?? 90} kpiTargets={kpiTargets ?? { first_response_hours: 4, average_resolution_hours: 24, sla_compliance_rate: 0.95, overdue_count: 0, repeat_rate: 0.05, tickets_per_agent: 10, backlog_count: 10 }} />
    </div>
  );
}

import { redirect } from "next/navigation";
import { EndUserDashboard } from "@/components/dashboard/end-user-dashboard";
import { ServiceDashboard } from "@/components/dashboard/service-dashboard";
import {
  getCurrentContext,
  getDashboardTickets,
  getServiceDashboardMetrics,
  getServiceTeams,
  getTicketSlaPolicies,
  getAgentAvailability,
  getAssets,
  getTicketAutomationSettings,
  getRequesterDepartments
} from "@/lib/data";
import { allDepartmentsConfig, getServiceDepartmentConfig } from "@/lib/service-departments";
import { measureTiming } from "@/lib/supabase/timing";
import type { Asset } from "@/lib/types";

type DashboardPageProps = {
  searchParams: Promise<{ team?: string; requester_department_id?: string; location?: string; asset_type?: string; asset?: string; q?: string; status?: string; priority?: string; category?: string; view?: string }>;
};

function getCurrentTimestamp() {
  return Date.now();
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const { profile } = await measureTiming("/dashboard", "dashboard.auth-profile-check", getCurrentContext);
  if (!profile) redirect("/login");
  const renderedAt = getCurrentTimestamp();

  if (profile.user_side === "client") {
    let tickets;
    let slaPolicies;
    let workstationAssets: Asset[] = [];
    let loadError: string | null = null;
    try {
      const [loadedTickets, loadedSlaPolicies, loadedAssets] = await Promise.all([
        measureTiming("/dashboard", "dashboard.tickets", getDashboardTickets),
        measureTiming("/dashboard", "dashboard.sla-policies", getTicketSlaPolicies),
        measureTiming("/dashboard", "dashboard.assets", getAssets)
      ]);
      tickets = loadedTickets;
      slaPolicies = loadedSlaPolicies;
      workstationAssets = loadedAssets.filter((asset) => asset.assigned_to === profile.id && asset.status === "active");
    } catch (error) {
      loadError = error instanceof Error ? error.message : "An unexpected error occurred.";
    }
    return (
      <EndUserDashboard
        name={profile.full_name}
        department={profile.requester_department}
        assets={workstationAssets}
        tickets={tickets}
        slaPolicies={slaPolicies}
        loadError={loadError}
        renderedAt={renderedAt}
      />
    );
  }

  const params = await searchParams;
  const isAdmin = profile.user_side === "admin";
  const [teams, requesterDepartments] = await Promise.all([
    isAdmin ? measureTiming("/dashboard", "dashboard.service-teams", getServiceTeams) : Promise.resolve([]),
    measureTiming("/dashboard", "dashboard.requester-departments", () => getRequesterDepartments({ includeInactive: true }))
  ]);
  const requestedTeamId = isAdmin && params.team && /^\d+$/.test(params.team)
    ? Number(params.team)
    : null;
  const selectedTeam = requestedTeamId
    ? teams.find((team) => team.id === requestedTeamId) ?? null
    : null;
  const selectedTeamId = selectedTeam?.id ?? null;
  const requestedRequesterDepartment = params.requester_department_id;
  const selectedRequesterDepartmentId = requestedRequesterDepartment === "none"
    ? "none"
    : isAdmin && requestedRequesterDepartment && /^\d+$/.test(requestedRequesterDepartment)
      ? requesterDepartments.find((item) => item.id === Number(requestedRequesterDepartment))?.id ?? null
      : null;
  const selectedRequesterDepartment = typeof selectedRequesterDepartmentId === "number"
    ? requesterDepartments.find((item) => item.id === selectedRequesterDepartmentId) ?? null
    : null;
  const serviceTeamId = isAdmin
    ? selectedTeamId ?? undefined
    : profile.service_team_id ?? -1;

  const [tickets, slaPolicies, metrics, availability, assets, automationSettings] = await Promise.all([
    measureTiming("/dashboard", "dashboard.tickets", () => getDashboardTickets(serviceTeamId, selectedRequesterDepartmentId ?? undefined)),
    measureTiming("/dashboard", "dashboard.sla-policies", getTicketSlaPolicies),
    measureTiming("/dashboard", "dashboard.metrics", () => getServiceDashboardMetrics(serviceTeamId, selectedRequesterDepartmentId ?? undefined)),
    measureTiming("/dashboard", "dashboard.availability", () => getAgentAvailability(isAdmin ? undefined : profile.service_team_id)),
    measureTiming("/dashboard", "dashboard.assets", getAssets),
    measureTiming("/dashboard", "dashboard.automation-settings", getTicketAutomationSettings)
  ]);
  const department = isAdmin
    ? selectedTeam
      ? getServiceDepartmentConfig(selectedTeam.slug, selectedTeam.name)
      : allDepartmentsConfig
    : getServiceDepartmentConfig(profile.service_team?.slug, profile.service_team?.name);
  return (
    <ServiceDashboard
      tickets={tickets}
      currentUserId={profile.id}
      department={department}
      slaPolicies={slaPolicies}
      metrics={metrics}
      availability={availability.map((agent) => ({ id: agent.user_id, name: agent.profiles.full_name ?? "Service provider", status: agent.status, lastSeenAt: agent.last_seen_at, teamId: agent.profiles.service_team_id }))}
      assets={assets}
      maxOpenTickets={automationSettings.maxOpenTickets}
      repeatThreshold={automationSettings.repeatThreshold}
      isAdmin={isAdmin}
      teams={teams}
      selectedTeamId={selectedTeamId}
      requesterDepartments={requesterDepartments}
      selectedRequesterDepartmentId={selectedRequesterDepartmentId}
      selectedRequesterDepartmentName={selectedRequesterDepartment?.name ?? (selectedRequesterDepartmentId === "none" ? "Department not set" : null)}
      renderedAt={renderedAt}
    />
  );
}

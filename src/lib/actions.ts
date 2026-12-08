"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildTicketRequesterSnapshot } from "@/lib/ticket-workstation";
import { calculateTicketPriority } from "@/lib/utils";
import { getSiteOrigin } from "@/lib/site-url";
import { sendTicketInProgressEmail } from "@/lib/ticket-email";
import type {
  Comment,
  AgentAvailabilityStatus,
  EmployeeRole,
  TicketImpact,
  TicketStatus,
  TicketUrgency,
  UserSide
} from "@/lib/types";

const validUserSides: UserSide[] = ["client", "employee", "admin"];

async function getAdminMutationContext() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in as an administrator to manage accounts." } as const;

  const { data: actor, error } = await supabase
    .from("profiles")
    .select("user_side, status")
    .eq("id", user.id)
    .maybeSingle();
  if (error || actor?.user_side !== "admin" || actor.status !== "active") {
    return { error: "Only active administrators can manage accounts." } as const;
  }

  try {
    return { actorId: user.id, adminClient: createAdminClient() } as const;
  } catch (cause) {
    return {
      error: cause instanceof Error ? cause.message : "Account management is not configured."
    } as const;
  }
}

function isUuid(id: string | null): id is string {
  return Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id));
}

function value(formData: FormData, name: string) {
  const raw = formData.get(name);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

async function getActiveTicketActor(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("user_side, status, service_team_id")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) return { error: `Could not verify your account: ${profileError.message}` } as const;
  if (!profile || profile.status !== "active") return { error: "Your account is not active." } as const;
  if (profile.user_side !== "employee") return { profile, roles: [] as string[] } as const;

  const { data: assignments, error: rolesError } = await supabase
    .from("user_roles")
    .select("roles(name)")
    .eq("user_id", userId);
  if (rolesError) return { error: `Could not verify your employee role: ${rolesError.message}` } as const;
  const roles = (assignments ?? [])
    .map((assignment) => (assignment.roles as { name?: string } | null)?.name)
    .filter((role): role is string => Boolean(role));
  return { profile, roles } as const;
}

async function getStaffMutationContext() {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return { ok: false as const, error: "Sign in as a service provider or administrator to manage assets." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { ok: false as const, error: actor.error };
  if (actor.profile.user_side === "client") return { ok: false as const, error: "Only service providers and administrators can manage assets." };
  try {
    return { ok: true as const, adminClient: createAdminClient() };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Asset management is not configured." };
  }
}

async function hasCcgWorkflowRole(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const { data, error } = await supabase.from("user_roles").select("roles(name)").eq("user_id", userId);
  if (error) return false;
  return (data ?? []).some((assignment) => {
    const roleName = (assignment.roles as { name?: string } | null)?.name;
    return roleName === "Personnel" || roleName === "Coordinator";
  });
}

async function isItSupportProvider(supabase: Awaited<ReturnType<typeof createClient>>, actor: { user_side: UserSide; service_team_id?: number | null }) {
  if (actor.user_side !== "employee" || !actor.service_team_id) return false;
  const { data } = await supabase.from("service_teams").select("id")
    .eq("id", actor.service_team_id).eq("slug", "it-support").eq("is_active", true).maybeSingle();
  return Boolean(data);
}

export async function signIn(_: unknown, formData: FormData) {
  const email = value(formData, "email");
  const rawPassword = formData.get("password");
  const password = typeof rawPassword === "string" && rawPassword.length > 0
    ? rawPassword
    : null;

  if (!email || !password) {
    return { error: "Enter your email and password." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) return { error: error.message };

  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("status")
      .eq("id", user.id)
      .maybeSingle();

    if (profile?.status === "inactive") {
      await supabase.auth.signOut();
      return { error: "This account is archived. Contact an administrator to restore access." };
    }
    const { data: account } = await supabase.from("profiles").select("user_side").eq("id", user.id).maybeSingle();
    if (account?.user_side === "employee") {
      await supabase.rpc("agent_login");
    }
  }

  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.rpc("agent_logout");
  await supabase.auth.signOut();
  redirect("/login");
}

export async function updateOwnDisplayName(formData: FormData) {
  const fullName = value(formData, "full_name");
  if (!fullName || fullName.length > 200) return { error: "Enter a display name up to 200 characters." };
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return { error: "Sign in to update your profile." };
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("full_name_change_used, status").eq("id", user.id).maybeSingle();
  if (profileError || !profile || profile.status !== "active") return { error: "Could not verify your active profile." };
  if (profile.full_name_change_used) return { error: "Your one-time display name change has already been used." };
  const { error } = await supabase.rpc("change_own_display_name", { p_full_name: fullName });
  if (error) return { error: error.message.includes("already used") ? "Your one-time display name change has already been used." : `Could not update display name: ${error.message}` };
  revalidatePath("/settings");
  revalidatePath("/dashboard");
  revalidatePath("/tickets");
  return { success: true };
}

export async function updateOwnRequesterDepartment(_: unknown, formData: FormData) {
  const departmentIdValue = value(formData, "requester_department_id");
  if (!departmentIdValue || !/^\d+$/.test(departmentIdValue)) {
    return { error: "Choose an active requester department." };
  }
  const departmentId = Number(departmentIdValue);
  if (!Number.isSafeInteger(departmentId)) return { error: "Choose a valid requester department." };

  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return { error: "Sign in to update your requester department." };

  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("user_side, status").eq("id", user.id).maybeSingle();
  if (profileError || !profile || profile.status !== "active" || profile.user_side !== "client") {
    return { error: "Only active requesters can update their own department." };
  }

  const { data: department, error: departmentError } = await supabase.from("requester_departments")
    .select("id").eq("id", departmentId).eq("is_active", true).maybeSingle();
  if (departmentError || !department) return { error: "Choose an active requester department." };

  let adminClient;
  try {
    adminClient = createAdminClient();
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Profile updates are not configured." };
  }

  const { data: updatedProfile, error: updateError } = await adminClient.from("profiles")
    .update({ requester_department_id: departmentId })
    .eq("id", user.id)
    .eq("user_side", "client")
    .eq("status", "active")
    .select("id")
    .maybeSingle();
  if (updateError) return { error: `Could not update your requester department: ${updateError.message}` };
  if (!updatedProfile) return { error: "Your requester profile changed. Refresh the page and try again." };

  revalidatePath("/settings");
  revalidatePath("/dashboard");
  revalidatePath("/tickets");
  revalidatePath("/tickets/new");
  return { success: true };
}

export async function updateOwnPassword(formData: FormData) {
  const password = formData.get("password");
  const confirmation = formData.get("confirm_password");
  if (typeof password !== "string" || password.length < 8 || password.length > 128) return { error: "Choose a password between 8 and 128 characters." };
  if (password !== confirmation) return { error: "The passwords do not match." };
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return { error: "Sign in to update your password." };
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: `Could not update password: ${error.message}` };
  revalidatePath("/settings");
  return { success: true };
}

export async function inviteUser(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) return { error: "Sign in as an administrator to invite users." };

  const { data: actor } = await supabase
    .from("profiles")
    .select("user_side, status")
    .eq("id", user.id)
    .maybeSingle();

  if (actor?.user_side !== "admin" || actor.status !== "active") {
    return { error: "Only active administrators can invite users." };
  }

  const fullName = value(formData, "full_name");
  const email = value(formData, "email")?.toLowerCase();
  const requestedSide = value(formData, "user_side");
  const userSide: UserSide | null =
    requestedSide === "client" || requestedSide === "employee" || requestedSide === "admin" ? requestedSide : null;

  if (!fullName || !email || !userSide) {
    return { error: "Enter a name, email, and valid account type." };
  }

  const requestedDepartmentId = value(formData, "requester_department_id");
  const requesterDepartmentId = userSide === "client" && requestedDepartmentId && /^\d+$/.test(requestedDepartmentId)
    ? Number(requestedDepartmentId)
    : null;
  if (userSide === "client" && !requesterDepartmentId) {
    return { error: "Choose a requester department for this end user." };
  }
  if (requesterDepartmentId) {
    const { data: department, error: departmentError } = await supabase.from("requester_departments")
      .select("id").eq("id", requesterDepartmentId).eq("is_active", true).maybeSingle();
    if (departmentError || !department) return { error: "Choose an active requester department." };
  }

  const requestedTeamId = value(formData, "service_team_id");
  const serviceTeamId = userSide === "employee" && requestedTeamId && /^\d+$/.test(requestedTeamId)
    ? Number(requestedTeamId)
    : null;
  if (userSide === "employee" && !serviceTeamId) {
    return { error: "Choose a service team for this service provider." };
  }

  const validRoles: EmployeeRole[] = [
    "Coordinator",
    "Personnel",
    "Manager"
  ];
  const selectedRoles = formData
    .getAll("roles")
    .filter((role): role is EmployeeRole =>
      typeof role === "string" && validRoles.includes(role as EmployeeRole)
    );

  if (userSide === "employee" && selectedRoles.length === 0) {
    return { error: "Select at least one service provider role." };
  }

  if (serviceTeamId) {
    const { data: team, error: teamError } = await supabase.from("service_teams")
      .select("id").eq("id", serviceTeamId).eq("is_active", true).maybeSingle();
    if (teamError || !team) return { error: "Choose an active service team." };
  }

  let adminClient;
  try {
    adminClient = createAdminClient();
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Admin invitations are not configured."
    };
  }

  let siteUrl: string;
  try {
    siteUrl = getSiteOrigin();
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invitation URL configuration is invalid." };
  }

  const { data: invitation, error: inviteError } =
    await adminClient.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName },
      redirectTo: `${siteUrl}/auth/callback`
    });

  if (inviteError || !invitation.user) {
    return { error: inviteError?.message ?? "The invitation could not be sent." };
  }

  const { error: profileError } = await adminClient
    .from("profiles")
    .update({
      full_name: fullName,
      email,
      user_side: userSide,
      service_team_id: serviceTeamId,
      requester_department_id: requesterDepartmentId,
      status: "active",
      invitation_pending: true
    })
    .eq("id", invitation.user.id);

  if (profileError) {
    return { error: `Invitation sent, but profile setup failed: ${profileError.message}` };
  }

  if (userSide === "employee") {
    const { data: roleRows, error: roleLookupError } = await adminClient
      .from("roles")
      .select("id, name")
      .in("name", selectedRoles)
      .returns<Array<{ id: number; name: EmployeeRole }>>();

    if (roleLookupError) {
      return { error: `Invitation sent, but roles could not be loaded: ${roleLookupError.message}` };
    }

    const userRoles = (roleRows ?? []).map((role) => ({
      user_id: invitation.user.id,
      role_id: role.id
    }));

    if (userRoles.length !== selectedRoles.length) {
      return { error: "Invitation sent, but one or more selected roles are not configured." };
    }

    const { error: roleInsertError } = await adminClient.from("user_roles").insert(userRoles);
    if (roleInsertError) {
      return { error: `Invitation sent, but roles could not be assigned: ${roleInsertError.message}` };
    }
  }

  revalidatePath("/admin/users");
  return { success: `Invitation sent to ${email}.` };
}

export async function resendUserInvitation(userId: string) {
  const context = await getAdminMutationContext();
  if ("error" in context) return { error: context.error };
  if (!isUuid(userId)) return { error: "The account ID is invalid." };

  const { data: profile, error: profileError } = await context.adminClient
    .from("profiles")
    .select("id, email, full_name, invitation_pending, status")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) return { error: `Could not load the account: ${profileError.message}` };
  if (!profile?.email || !profile.invitation_pending) {
    return { error: "This account does not have a pending invitation." };
  }
  if (profile.status !== "active") return { error: "Restore this account before resending its invitation." };

  let siteUrl: string;
  try {
    siteUrl = getSiteOrigin();
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invitation URL configuration is invalid." };
  }

  const { data: invitation, error: invitationError } = await context.adminClient.auth.admin.inviteUserByEmail(profile.email, {
    data: { full_name: profile.full_name ?? "" },
    redirectTo: `${siteUrl}/auth/callback`
  });
  if (invitationError || invitation.user?.id !== profile.id) {
    return { error: invitationError?.message ?? "Supabase did not resend the invitation for this account." };
  }
  revalidatePath("/admin/users");
  return { success: `Invitation resent to ${profile.email}.` };
}

export async function verifyInvitation(formData: FormData) {
  const tokenHash = value(formData, "token_hash");
  if (!tokenHash || tokenHash.length > 2048) {
    return { error: "The invitation link is missing or invalid. Ask an administrator to send a new invitation." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({
    token_hash: tokenHash,
    type: "invite"
  });
  if (error) {
    if (error.code === "otp_expired") {
      return { error: "This invitation link has expired or has already been used. Ask an administrator to send a new invitation." };
    }
    return { error: `The invitation could not be verified: ${error.message}` };
  }

  revalidatePath("/accept-invitation");
  return { success: true };
}

export async function completeInvitation(formData: FormData) {
  const fullName = value(formData, "full_name");
  const password = formData.get("password");
  const confirmPassword = formData.get("confirm_password");

  if (!fullName || fullName.length > 200) {
    return { error: "Enter your name (up to 200 characters)." };
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return { error: "Choose a password between 8 and 128 characters." };
  }
  if (password !== confirmPassword) {
    return { error: "The passwords do not match." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return { error: "This invitation link is invalid or has expired. Ask an administrator to send a new invitation." };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("invitation_pending, status")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    return { error: `Could not verify your invitation: ${profileError.message}` };
  }
  if (profile?.invitation_pending !== true || profile.status !== "active") {
    return { error: "This account does not have a pending invitation. Sign in or contact an administrator." };
  }

  const { error: authUpdateError } = await supabase.auth.updateUser({
    password,
    data: { full_name: fullName }
  });
  if (authUpdateError) {
    return { error: `Your password could not be saved: ${authUpdateError.message}` };
  }

  const { error: completionError } = await supabase.rpc("complete_invitation", {
    p_full_name: fullName
  });
  if (completionError) {
    return {
      error: `Your password was saved, but your profile could not be completed: ${completionError.message}. Please submit the form again or contact an administrator.`
    };
  }

  revalidatePath("/settings");
  revalidatePath("/admin/users");
  return { success: true };
}

export async function updateManagedUser(formData: FormData) {
  const context = await getAdminMutationContext();
  if (context.error || !context.adminClient) return { error: context.error ?? "Administrator access is unavailable." };

  const userId = value(formData, "user_id");
  const requestedSide = value(formData, "user_side");
  if (!isUuid(userId) || !requestedSide || !validUserSides.includes(requestedSide as UserSide)) {
    return { error: "Choose a valid account and account type." };
  }

  const userSide = requestedSide as UserSide;
  if (userId === context.actorId && userSide !== "admin") {
    return { error: "You cannot remove your own administrator access." };
  }

  const requestedDepartmentId = value(formData, "requester_department_id");
  const requesterDepartmentId = userSide === "client" && requestedDepartmentId && /^\d+$/.test(requestedDepartmentId)
    ? Number(requestedDepartmentId)
    : null;
  if (userSide === "client" && !requesterDepartmentId) {
    return { error: "Choose a requester department for this end user." };
  }
  if (requesterDepartmentId) {
    const { data: department, error } = await context.adminClient.from("requester_departments")
      .select("id").eq("id", requesterDepartmentId).eq("is_active", true).maybeSingle();
    if (error || !department) return { error: "Choose an active requester department." };
  }

  const { data: target, error: targetError } = await context.adminClient
    .from("profiles")
    .select("id, user_side, status")
    .eq("id", userId)
    .maybeSingle();
  if (targetError || !target) return { error: "That account could not be found." };

  const requestedTeamId = value(formData, "service_team_id");
  const serviceTeamId = userSide === "employee" && requestedTeamId && /^\d+$/.test(requestedTeamId)
    ? Number(requestedTeamId)
    : null;
  if (userSide === "employee" && !serviceTeamId) {
    return { error: "Choose a service team for this service provider." };
  }
  if (serviceTeamId) {
    const { data: team, error } = await context.adminClient.from("service_teams")
      .select("id").eq("id", serviceTeamId).eq("is_active", true).maybeSingle();
    if (error || !team) return { error: "Choose an active service team." };
  }

  if (target.user_side === "admin" && target.status === "active" && userSide !== "admin") {
    const { count, error } = await context.adminClient
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("user_side", "admin")
      .eq("status", "active")
      .neq("id", userId);
    if (error) return { error: `Could not verify administrator access: ${error.message}` };
    if (!count) return { error: "You cannot remove the last active administrator." };
  }

  const requestedRoleIds = userSide === "employee"
    ? [...new Set(formData.getAll("role_ids").map((raw) => Number(raw)).filter((id) => Number.isInteger(id) && id > 0))]
    : [];
  if (userSide === "employee" && requestedRoleIds.length === 0) {
    return { error: "Assign at least one employee role." };
  }

  if (requestedRoleIds.length > 0) {
    const { data: roles, error } = await context.adminClient
      .from("roles")
      .select("id, name")
      .in("id", requestedRoleIds)
      .in("name", ["Coordinator", "Personnel", "Manager"]);
    if (error) return { error: `Could not verify employee roles: ${error.message}` };
    if ((roles?.length ?? 0) !== requestedRoleIds.length) {
      return { error: "One or more selected employee roles are invalid." };
    }
  }

  if (requestedRoleIds.length > 0) {
    const { error } = await context.adminClient.from("user_roles").upsert(
      requestedRoleIds.map((roleId) => ({ user_id: userId, role_id: roleId })),
      { onConflict: "user_id,role_id", ignoreDuplicates: true }
    );
    if (error) return { error: `Could not assign employee roles: ${error.message}` };
  }

  const { error: profileError } = await context.adminClient
    .from("profiles")
    .update({ user_side: userSide, service_team_id: serviceTeamId, requester_department_id: requesterDepartmentId })
    .eq("id", userId);
  if (profileError) return { error: `Could not update account type: ${profileError.message}` };

  let roleDelete = context.adminClient.from("user_roles").delete().eq("user_id", userId);
  if (requestedRoleIds.length > 0) {
    roleDelete = roleDelete.not("role_id", "in", `(${requestedRoleIds.join(",")})`);
  }
  const { error: roleError } = await roleDelete;
  if (roleError) {
    return { error: `Account type was updated, but employee roles could not be synchronized: ${roleError.message}` };
  }

  revalidatePath("/admin/users");
  revalidatePath("/dashboard");
  revalidatePath("/settings");
  revalidatePath("/tickets/new");
  return { success: "Account details updated." };
}

async function setManagedUserStatus(formData: FormData, status: "active" | "inactive") {
  const context = await getAdminMutationContext();
  if (context.error || !context.adminClient) return { error: context.error ?? "Administrator access is unavailable." };

  const userId = value(formData, "user_id");
  if (!isUuid(userId)) return { error: "Choose a valid account." };
  if (userId === context.actorId && status === "inactive") {
    return { error: "You cannot deactivate your own administrator account." };
  }

  const { data: target, error: targetError } = await context.adminClient
    .from("profiles")
    .select("id, user_side, status")
    .eq("id", userId)
    .maybeSingle();
  if (targetError || !target) return { error: "That account could not be found." };

  if (status === "inactive" && target.user_side === "admin" && target.status === "active") {
    const { count, error } = await context.adminClient
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("user_side", "admin")
      .eq("status", "active")
      .neq("id", userId);
    if (error) return { error: `Could not verify administrator access: ${error.message}` };
    if (!count) return { error: "You cannot deactivate the last active administrator." };
  }

  const { error } = await context.adminClient
    .from("profiles")
    .update({ status })
    .eq("id", userId);
  if (error) return { error: `Could not ${status === "active" ? "restore" : "deactivate"} account: ${error.message}` };

  revalidatePath("/admin/users");
  revalidatePath("/dashboard");
  return { success: status === "active" ? "Account access restored." : "Account deactivated." };
}

export async function deactivateUser(formData: FormData) {
  return setManagedUserStatus(formData, "inactive");
}

export async function reactivateUser(formData: FormData) {
  return setManagedUserStatus(formData, "active");
}

export async function createTicket(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) return { error: "Please sign in before submitting a ticket." };

  const { data: requesterProfile, error: profileError } = await supabase
    .from("profiles")
    .select("status, user_side, requester_department_id")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    return { error: `Could not verify your support profile: ${profileError.message}` };
  }
  if (!requesterProfile) {
    return {
      error: "Your account is missing its support profile. Ask an administrator to run the latest Supabase migrations."
    };
  }
  if (requesterProfile.status !== "active") {
    return { error: "This account is archived. Contact an administrator to restore access." };
  }
  if (requesterProfile.user_side !== "client") {
    return { error: "Only end users can submit support tickets." };
  }
  if (!requesterProfile.requester_department_id) {
    return { error: "Your requester department is not set. Contact an administrator before submitting a ticket." };
  }
  const { data: requesterDepartment, error: requesterDepartmentError } = await supabase
    .from("requester_departments").select("id").eq("id", requesterProfile.requester_department_id).eq("is_active", true).maybeSingle();
  if (requesterDepartmentError || !requesterDepartment) {
    return { error: "Your requester department is inactive. Contact an administrator before submitting a ticket." };
  }

  const { data: currentSide, error: currentSideError } =
    await supabase.rpc("current_side");
  if (currentSideError) {
    return {
      error: `Could not verify your database access role: ${currentSideError.message}`
    };
  }
  if (!currentSide) {
    return {
      error: `Supabase does not recognize this account as active (profile status: ${requesterProfile.status}, account type: ${requesterProfile.user_side}). Sign out and back in; if this continues, ask an administrator to verify the profile and tickets INSERT policy.`
    };
  }

  const title = value(formData, "title");
  const description = value(formData, "description");
  const teamSlug = value(formData, "service_team_slug") ?? "it-support";
  const allowedCcgRequestTypes = ["unit_rate", "vendor_list", "tor_contracts"] as const;
  const submittedCcgTypes = formData.getAll("ccg_request_types").filter((entry): entry is string => typeof entry === "string");
  const requestedCcgPrimary = value(formData, "ccg_request_type");
  const ccgRequestTypes = allowedCcgRequestTypes.filter((type) => submittedCcgTypes.includes(type));
  const ccgRequestScope = value(formData, "ccg_request_scope");
  if (ccgRequestTypes.length === 0 && requestedCcgPrimary && allowedCcgRequestTypes.includes(requestedCcgPrimary as typeof allowedCcgRequestTypes[number])) {
    ccgRequestTypes.push(requestedCcgPrimary as typeof allowedCcgRequestTypes[number]);
  }
  const ccgRequestType = ccgRequestTypes.includes("unit_rate") && ccgRequestScope === "per_material"
    ? "unit_rate"
    : ccgRequestTypes.includes("vendor_list")
      ? "vendor_list"
      : ccgRequestTypes.includes("tor_contracts")
        ? "tor_contracts"
        : ccgRequestTypes.includes("unit_rate") ? "unit_rate" : null;
  const ccgProcurementInScope = value(formData, "ccg_procurement_in_scope");
  const requestedType = value(formData, "request_type") ?? "service_request";
  const requestTypes = ["service_request", "access_request", "incident_report"] as const;
  const requestType = requestTypes.find((option) => option === requestedType);
  const requestedCategory = value(formData, "service_category") ?? "";
  const serviceCategories = ["hardware", "software", "network", "microsoft", "security", "other_services"] as const;
  const serviceCategory = serviceCategories.find((option) => option === requestedCategory);
  const assetIdInput = value(formData, "asset_id");
  const locationSnapshotInput = value(formData, "location_snapshot")?.trim() ?? "";
  const impacts: TicketImpact[] = ["low", "medium", "high"];
  const urgencies: TicketUrgency[] = ["low", "medium", "high"];
  const impact = impacts.find((option) => option === value(formData, "impact"));
  const urgency = urgencies.find((option) => option === value(formData, "urgency"));

  if (!title || !description) {
    return { error: "Enter a title and details for your request." };
  }
  if (title.length > 200 || description.length > 10000) {
    return { error: "Keep the title to 200 characters and the request details to 10,000 characters or fewer." };
  }
  if (!requestType) return { error: "Choose a valid request type." };
  if (!serviceCategory) return { error: "Choose a valid service category." };
  if (assetIdInput && !/^\d+$/.test(assetIdInput)) return { error: "Choose a valid asset." };
  if (locationSnapshotInput.length > 160) return { error: "Keep the cubicle or location to 160 characters or fewer." };
  if (!impact || !urgency) return { error: "Choose a valid impact and urgency." };
  const needsPriorityReview = impact === "high" || urgency === "high";
  const effectiveImpact: TicketImpact = needsPriorityReview ? "medium" : impact;
  const effectiveUrgency: TicketUrgency = needsPriorityReview ? "medium" : urgency;
  const priority = calculateTicketPriority(effectiveImpact, effectiveUrgency);

  const { data: serviceTeam, error: teamError } = await supabase.from("service_teams")
    .select("id, slug, is_in_scope, is_active")
    .eq("slug", teamSlug).maybeSingle();
  if (teamError || !serviceTeam?.is_active || !serviceTeam.is_in_scope) {
    return { error: "Choose an active service team." };
  }
  if (serviceTeam.slug !== "it-support" && serviceTeam.slug !== "cost-control") return { error: "Choose an available service team." };
  if (serviceTeam.slug === "cost-control" && ccgProcurementInScope !== "false") {
    return { error: "CCG cannot accept requests that include Procurement in their scope. Please contact the Procurement team." };
  }
  if (serviceTeam.slug === "cost-control" && (
    ccgRequestTypes.length === 0
    || !ccgRequestTypes.includes(ccgRequestType as typeof allowedCcgRequestTypes[number])
    || (ccgRequestTypes.includes("unit_rate") && !["whole_boq", "per_material"].includes(ccgRequestScope ?? ""))
    || (!ccgRequestTypes.includes("unit_rate") && ccgRequestScope !== null)
  )) return { error: "Select one or more CCG request types and choose the unit-rate scope if applicable." };
  if (serviceTeam.slug === "cost-control" && (assetIdInput || locationSnapshotInput)) {
    return { error: "Asset and location details are only available for IT Support requests." };
  }
  let selectedAssetId: number | null = null;
  let selectedAssetLocation: string | null = null;
  if (assetIdInput) {
    selectedAssetId = Number(assetIdInput);
    if (!Number.isSafeInteger(selectedAssetId)) return { error: "Choose a valid asset." };
    const { data: selectedAsset, error: assetError } = await supabase.from("assets")
      .select("id, assigned_to, status, cubicle_or_location").eq("id", selectedAssetId).maybeSingle();
    if (assetError || !selectedAsset || (selectedAsset.assigned_to && selectedAsset.assigned_to !== user.id)) {
      return { error: "Choose an asset assigned to you or available as shared equipment." };
    }
    if (selectedAsset.status !== "active") return { error: "Choose an active asset." };
    selectedAssetLocation = selectedAsset.cubicle_or_location;
  }

  const requesterSnapshot = buildTicketRequesterSnapshot(
    requesterProfile.requester_department_id,
    locationSnapshotInput,
    selectedAssetLocation
  );
  const { data: ticket, error } = await supabase
    .from("tickets")
    .insert({
      title,
      description,
      requester_id: user.id,
      service_team_id: serviceTeam.id,
      request_type: requestType,
      service_category: serviceCategory,
      asset_id: selectedAssetId,
      ...requesterSnapshot,
      ccg_request_type: serviceTeam.slug === "cost-control" ? ccgRequestType : null,
      ccg_request_types: serviceTeam.slug === "cost-control" ? ccgRequestTypes : [],
      // The database policy requires a scope whenever Unit rate is selected,
      // even when another selected service becomes the primary request type.
      ccg_request_scope: serviceTeam.slug === "cost-control" && ccgRequestTypes.includes("unit_rate") ? ccgRequestScope : null,
      ccg_procurement_in_scope: serviceTeam.slug === "cost-control" ? false : null,
      impact: effectiveImpact,
      urgency: effectiveUrgency,
      reported_impact: impact,
      reported_urgency: urgency,
      priority_reviewed_at: needsPriorityReview ? null : new Date().toISOString(),
      // Confidentiality is no longer a ticket creation option. Keep the database
      // access guards in place for any legacy confidential tickets.
      is_confidential: false,
      priority,
      status: "open"
    })
    .select("id")
    .single();

  if (error || !ticket) {
    if (error?.code === "42501") {
      const accessSideLabel = currentSide === "client"
        ? "Employee/end user (internal account type: client)"
        : currentSide;
      return {
        error: `Supabase denied ticket creation: ${error.message} (database access side: ${accessSideLabel}, profile status: ${requesterProfile.status}, profile account type: Employee/end user [${requesterProfile.user_side}]). This can be caused by either the tickets INSERT policy or the SELECT policy needed to return the new ticket. Check the Supabase database logs before changing policies.`
      };
    }
    return { error: error?.message ?? "The ticket could not be created." };
  }

  revalidatePath("/tickets");
  revalidatePath("/dashboard");
  revalidatePath("/cost-control");
  return { ticketId: String(ticket.id), userId: user.id };
}

export async function linkRelatedTicket(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to link related tickets." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side === "client") {
    return { error: "Only staff can link related tickets." };
  }

  const ticketId = value(formData, "ticket_id");
  const ticketNumber = value(formData, "related_ticket_no")?.toUpperCase();
  if (!ticketId || !/^\d+$/.test(ticketId) || !ticketNumber || ticketNumber.length > 40) {
    return { error: "Enter a valid ticket number." };
  }
  const { data: currentTicket, error: currentError } = await supabase
    .from("tickets").select("id").eq("id", ticketId).maybeSingle();
  if (currentError) return { error: currentError.message };
  if (!currentTicket) return { error: "You cannot access this ticket." };

  const { data: relatedTicket, error: relatedError } = await supabase
    .from("tickets").select("id").eq("ticket_no", ticketNumber).maybeSingle();
  if (relatedError) return { error: relatedError.message };
  if (!relatedTicket) return { error: "That ticket was not found or you do not have access to it." };
  if (Number(relatedTicket.id) === Number(ticketId)) {
    return { error: "A ticket cannot be linked to itself." };
  }

  const smallerId = Math.min(Number(ticketId), Number(relatedTicket.id));
  const largerId = Math.max(Number(ticketId), Number(relatedTicket.id));
  const { error } = await supabase.from("ticket_links").insert({
    ticket_id: smallerId,
    related_ticket_id: largerId,
    created_by: user.id
  });
  if (error?.code === "23505") return { error: "These tickets are already linked." };
  if (error) return { error: `Could not link these tickets: ${error.message}` };

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath(`/tickets/${relatedTicket.id}`);
  return { success: "Related ticket linked." };
}

export async function unlinkRelatedTicket(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to unlink tickets." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side === "client") return { error: "Only staff can unlink tickets." };

  const ticketId = value(formData, "ticket_id");
  const relatedTicketId = value(formData, "related_ticket_id");
  if (!ticketId || !/^\d+$/.test(ticketId) || !relatedTicketId || !/^\d+$/.test(relatedTicketId) || ticketId === relatedTicketId) {
    return { error: "Choose a valid related ticket." };
  }

  const smallerId = Math.min(Number(ticketId), Number(relatedTicketId));
  const largerId = Math.max(Number(ticketId), Number(relatedTicketId));
  const { data, error } = await supabase.from("ticket_links")
    .delete()
    .eq("ticket_id", smallerId)
    .eq("related_ticket_id", largerId)
    .select("ticket_id")
    .maybeSingle();
  if (error) return { error: `Could not unlink these tickets: ${error.message}` };
  if (!data) return { error: "The ticket link was not found or you do not have access to both tickets." };

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath(`/tickets/${relatedTicketId}`);
  return { success: "Ticket link removed." };
}

export async function addComment(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const ticketId = value(formData, "ticket_id");
  const body = value(formData, "body");
  const isInternal = value(formData, "is_internal") === "on";

  if (!ticketId || !body) {
    return { error: "Enter a comment before posting." };
  }
  if (body.length > 5000) return { error: "Comments must be 5,000 characters or fewer." };

  const { data: ticket, error: ticketError } = await supabase
    .from("tickets")
    .select("status")
    .eq("id", ticketId)
    .maybeSingle();
  if (ticketError || !ticket) {
    return { error: "The ticket could not be found or you do not have access to it." };
  }
  if (["resolved", "closed", "rejected"].includes(ticket.status)) {
    return { error: "This ticket is complete. The requester must reopen it before anyone can reply." };
  }

  const { data: comment, error } = await supabase
    .from("ticket_comments")
    .insert({
      ticket_id: ticketId,
      author_id: user.id,
      body,
      is_internal: isInternal
    })
    .select("*")
    .single<Comment>();

  if (error || !comment) {
    return { error: error?.message ?? "The comment could not be posted." };
  }

  revalidatePath(`/tickets/${ticketId}`);
  return { comment };
}

export async function submitTicketFeedback(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to rate this support experience." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "client") {
    return { error: "Only the ticket requester can submit feedback." };
  }

  const ticketId = value(formData, "ticket_id");
  const rawRating = value(formData, "rating");
  const comment = value(formData, "comment");
  const rating = rawRating && /^[1-5]$/.test(rawRating) ? Number(rawRating) : null;
  if (!ticketId || !/^\d+$/.test(ticketId) || !Number.isSafeInteger(Number(ticketId)) || !rating) {
    return { error: "Choose a rating from 1 to 5." };
  }
  if (comment && comment.length > 1000) {
    return { error: "Feedback must be 1,000 characters or fewer." };
  }

  const { data: ticket, error: ticketError } = await supabase
    .from("tickets")
    .select("id, status")
    .eq("id", ticketId)
    .eq("requester_id", user.id)
    .in("status", ["resolved", "closed"])
    .maybeSingle();
  if (ticketError) return { error: ticketError.message };
  if (!ticket) return { error: "Only your own resolved ticket can be rated." };

  const { error } = await supabase.from("ticket_feedback").insert({
    ticket_id: Number(ticketId),
    requester_id: user.id,
    rating,
    comment
  });
  if (error) {
    if (error.code === "23505") return { error: "Feedback has already been submitted for this ticket." };
    return { error: `Feedback could not be submitted: ${error.message}` };
  }

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/reports");
  revalidatePath("/performance");
  return { success: "Thank you. Your feedback has been submitted." };
}

export async function updateTicketStatus(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to update this ticket." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };

  const ticketId = value(formData, "ticket_id");
  const requestedStatus = value(formData, "status");
  const allowedStatuses: TicketStatus[] = [
    "open",
    "under_review",
    "assigned",
    "in_progress",
    "waiting_for_info",
    "resolved",
    "closed",
    "rejected"
  ];
  const status = allowedStatuses.find((option) => option === requestedStatus);

  if (!ticketId || !status) return { error: "Choose a valid ticket status." };

  if (actor.profile.user_side === "client") {
    if (status === "open") {
      const reason = value(formData, "reopen_reason");
      if (!/^\d+$/.test(ticketId) || !reason || reason.length < 5 || reason.length > 1000) {
        return { error: "Explain what still needs attention (5 to 1,000 characters)." };
      }
      const { data: reopened, error } = await supabase.rpc("reopen_own_ticket", {
        p_ticket_id: Number(ticketId),
        p_reason: reason
      });
      if (error) return { error: error.message };
      if (reopened !== true) return { error: "Only your own ticket can be reopened, and the reopen window may have ended." };
      revalidatePath(`/tickets/${ticketId}`);
      revalidatePath("/tickets");
      revalidatePath("/dashboard");
      revalidatePath("/inbox");
      revalidatePath("/queue");
      revalidatePath("/overdue");
      return { success: "Ticket reopened. The support team has been notified." };
    }
    if (status !== "closed") return { error: "You can only confirm completion or reopen your own ticket." };
    const { data: closed, error } = await supabase.rpc("close_own_resolved_ticket", {
      p_ticket_id: Number(ticketId)
    });
    if (error) return { error: error.message };
    if (closed !== true) return { error: "Only your own resolved ticket can be closed." };
    revalidatePath(`/tickets/${ticketId}`);
    revalidatePath("/tickets");
    revalidatePath("/dashboard");
    revalidatePath("/inbox");
    return { success: "Ticket marked as complete." };
  }
  const itSupportProvider = await isItSupportProvider(supabase, actor.profile);
  if (
    actor.profile.user_side !== "admin" &&
    !itSupportProvider &&
    !actor.roles.includes("Personnel") &&
    !actor.roles.includes("Coordinator")
  ) {
    return { error: "Only Personnel, Coordinators, or administrators can update ticket status." };
  }

  const { data: ticketForResolution, error: ticketForResolutionError } = await supabase
    .from("tickets")
    .select("ticket_no, title, requester_id, request_type, service_team_id, is_confidential, assigned_to, status, ccg_request_type, ccg_request_types, ccg_request_scope, ccg_database_result, ccg_followup_type, ccg_followup_status")
    .eq("id", ticketId)
    .maybeSingle();
  if (ticketForResolutionError) return { error: ticketForResolutionError.message };
  if (!ticketForResolution) return { error: "You do not have permission to update this ticket." };
  if (["resolved", "closed"].includes(ticketForResolution.status) && status !== ticketForResolution.status) {
    return { error: "This ticket is complete. The requester must reopen it before its status can change." };
  }
  if (
    actor.profile.user_side === "employee" &&
    (ticketForResolution.service_team_id !== actor.profile.service_team_id ||
      (ticketForResolution.is_confidential && ticketForResolution.assigned_to !== user.id))
  ) {
    return { error: "You can only update tickets assigned to your service team. Confidential tickets require you to be the assignee." };
  }
  const resolutionNotes = value(formData, "resolution_notes");
  const ccgRequestTypes = ticketForResolution.ccg_request_types?.length
    ? ticketForResolution.ccg_request_types
    : ticketForResolution.ccg_request_type ? [ticketForResolution.ccg_request_type] : [];
  const needsCcgDatabaseCheck = !(ccgRequestTypes.length === 1 && ccgRequestTypes.includes("unit_rate") && ticketForResolution.ccg_request_scope === "whole_boq");
  let ccgDatabaseResult = ticketForResolution.ccg_database_result;
  let ccgFollowupType = ticketForResolution.ccg_followup_type;
  let ccgFollowupStatus = ticketForResolution.ccg_followup_status;
  if (ticketForResolution.ccg_request_type && ticketForResolution.status === "under_review" && ["in_progress", "resolved"].includes(status)) {
    if (!needsCcgDatabaseCheck) {
      ccgDatabaseResult = "not_required";
    } else {
      const selectedResult = value(formData, "ccg_database_result");
      if (selectedResult !== "available" && selectedResult !== "unavailable") {
        return { error: "Record the relevant database check before continuing this CCG request." };
      }
      ccgDatabaseResult = selectedResult;
    }
    const needsVendorQuote = ccgDatabaseResult === "unavailable"
      && ccgRequestTypes.includes("unit_rate")
      && ticketForResolution.ccg_request_scope === "per_material";
    const needsVendorSearch = ccgDatabaseResult === "unavailable" && ccgRequestTypes.includes("vendor_list");
    if (needsVendorQuote || needsVendorSearch) {
      if (status === "resolved") return { error: "Start the vendor quote or search before submitting the final response." };
      const expectedType = needsVendorQuote ? "vendor_quote" : "vendor_search";
      const existingFollowupStillApplies = ticketForResolution.ccg_followup_type === expectedType
        && ticketForResolution.ccg_database_result === ccgDatabaseResult;
      ccgFollowupType = expectedType;
      ccgFollowupStatus = existingFollowupStillApplies ? ticketForResolution.ccg_followup_status : "pending";
    } else {
      ccgFollowupType = null;
      ccgFollowupStatus = null;
    }
  } else if (ticketForResolution.ccg_request_type && ticketForResolution.status === "in_progress" && ticketForResolution.ccg_followup_type) {
    const selectedFollowup = value(formData, "ccg_followup_status");
    if (selectedFollowup) {
      if (!["pending", "completed", "vendor_unresponsive", "unsuitable"].includes(selectedFollowup)) {
        return { error: "Choose a valid vendor follow-up result." };
      }
      ccgFollowupStatus = selectedFollowup as typeof ccgFollowupStatus;
    }
    if (status === "resolved" && (!ccgFollowupStatus || ccgFollowupStatus === "pending")) {
      return { error: "Complete the vendor follow-up or record why the vendor could not provide a suitable response." };
    }
  }
  if (status === "resolved" && (!resolutionNotes || resolutionNotes.length < 10 || resolutionNotes.length > 5000)) {
    return { error: "Document the root cause and fix in a resolution note (10–5,000 characters) before resolving this ticket." };
  }

  const update: {
    status: TicketStatus;
    resolution_notes?: string;
    resolved_at?: string | null;
    ccg_database_result?: string | null;
    ccg_followup_type?: string | null;
    ccg_followup_status?: string | null;
  } = { status };
  if (ticketForResolution.ccg_request_type) {
    update.ccg_database_result = ccgDatabaseResult;
    update.ccg_followup_type = ccgFollowupType;
    update.ccg_followup_status = ccgFollowupStatus;
  }
  if (status === "resolved") update.resolved_at = new Date().toISOString();
  else update.resolved_at = null;
  if (resolutionNotes) {
    update.resolution_notes = resolutionNotes;
  }

  const { data, error } = await supabase
    .from("tickets")
    .update(update)
    .eq("id", ticketId)
    .select("id")
    .maybeSingle();

  if (error) return { error: error.message };
  if (!data) return { error: "You do not have permission to update this ticket." };

  let emailNotice = "";
  if (status === "in_progress" && ticketForResolution.status !== "in_progress") {
    const { data: requester } = await supabase.from("profiles")
      .select("email, full_name").eq("id", ticketForResolution.requester_id).maybeSingle();
    if (requester?.email) {
      const emailResult = await sendTicketInProgressEmail({
        to: requester.email,
        requesterName: requester.full_name,
        ticketNumber: ticketForResolution.ticket_no,
        title: ticketForResolution.title
      });
      if (emailResult === "not_configured") emailNotice = " Email notification is not configured yet.";
      if (emailResult === "failed") emailNotice = " The status changed, but the email could not be sent.";
    }
  }

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/dashboard");
  revalidatePath("/queue");
  revalidatePath("/inbox");
  revalidatePath("/cost-control");
  return { success: `Ticket status updated.${emailNotice}` };
}

export async function escalateIncidentToSoftwareCsr(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to escalate this incident." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "employee" || !actor.profile.service_team_id || !actor.roles.includes("Personnel")) {
    return { error: "Only IT Support Personnel can escalate a software incident." };
  }

  const ticketId = value(formData, "ticket_id");
  if (!ticketId || !/^\d+$/.test(ticketId) || !Number.isSafeInteger(Number(ticketId))) {
    return { error: "Choose a valid ticket." };
  }
  const { data: ticket, error: ticketError } = await supabase
    .from("tickets")
    .select("request_type, service_category, status, resolution_notes")
    .eq("id", ticketId)
    .maybeSingle();
  if (ticketError) return { error: ticketError.message };
  if (!ticket || ticket.request_type !== "incident_report" || ticket.service_category !== "software" || ticket.status !== "in_progress") {
    return { error: "Only software incidents in root cause analysis can be escalated." };
  }
  if (!ticket.resolution_notes?.trim()) {
    return { error: "Save the inspection and root cause findings before escalating this incident." };
  }

  const { data: escalated, error } = await supabase.rpc("escalate_incident_to_software_csr", {
    p_ticket_id: Number(ticketId)
  });
  if (error) return { error: error.message };
  if (escalated !== true) return { error: "This software incident could not be escalated. Refresh the ticket and try again." };

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/tickets");
  revalidatePath("/dashboard");
  revalidatePath("/inbox");
  revalidatePath("/queue");
  revalidatePath("/performance");
  return { success: "Incident escalated to the Software CSR team." };
}

export async function reviewTicketPriority(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to review ticket impact and urgency." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "employee" || !actor.profile.service_team_id || !actor.roles.includes("Personnel")) {
    return { error: "Only service provider Personnel can review ticket priority." };
  }

  const ticketId = value(formData, "ticket_id");
  if (!ticketId || !/^\d+$/.test(ticketId) || !Number.isSafeInteger(Number(ticketId))) {
    return { error: "Choose a valid ticket." };
  }
  const impacts: TicketImpact[] = ["low", "medium", "high"];
  const urgencies: TicketUrgency[] = ["low", "medium", "high"];
  const impact = impacts.find((option) => option === value(formData, "impact"));
  const urgency = urgencies.find((option) => option === value(formData, "urgency"));
  if (!impact || !urgency) return { error: "Choose a valid impact and urgency." };

  const { data: ticket, error: ticketError } = await supabase
    .from("tickets")
    .select("service_team_id, status")
    .eq("id", ticketId)
    .maybeSingle();
  if (ticketError) return { error: ticketError.message };
  if (!ticket || ticket.service_team_id !== actor.profile.service_team_id) {
    return { error: "You can only review tickets for your service team." };
  }
  if (["resolved", "closed", "rejected"].includes(ticket.status)) {
    return { error: "Priority can only be reviewed while a ticket is active." };
  }

  const { data, error } = await supabase
    .from("tickets")
    .update({
      impact,
      urgency,
      priority: calculateTicketPriority(impact, urgency),
      priority_reviewed_at: new Date().toISOString(),
      priority_reviewed_by: user.id
    })
    .eq("id", ticketId)
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "The ticket priority could not be reviewed." };

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/tickets");
  revalidatePath("/inbox");
  revalidatePath("/dashboard");
  revalidatePath("/reports");
  revalidatePath("/performance");
  return { success: `Priority reviewed as ${impact} impact and ${urgency} urgency.` };
}

export async function routeTicket(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to route this ticket." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  const itSupportProvider = await isItSupportProvider(supabase, actor.profile);
  if (
    actor.profile.user_side !== "admin" &&
    !itSupportProvider &&
    !actor.roles.includes("Coordinator")
  ) {
    return { error: "Only Coordinators or administrators can route tickets." };
  }

  const ticketId = value(formData, "ticket_id");
  const impacts: TicketImpact[] = ["low", "medium", "high"];
  const urgencies: TicketUrgency[] = ["low", "medium", "high"];
  const impact = impacts.find((option) => option === value(formData, "impact"));
  const urgency = urgencies.find((option) => option === value(formData, "urgency"));
  const priority = impact && urgency ? calculateTicketPriority(impact, urgency) : null;
  const assignedTo = value(formData, "assigned_to");
  const requestedStatus = value(formData, "status");
  const allowedStatuses: TicketStatus[] = [
    "open",
    "under_review",
    "assigned",
    "in_progress",
    "waiting_for_info",
    "resolved",
    "closed",
    "rejected"
  ];
  const status = allowedStatuses.find((option) => option === requestedStatus);

  if (!ticketId || !priority || !impact || !urgency || !status) {
    return { error: "Choose valid impact, urgency, assignee, and status values." };
  }
  if (["resolved", "closed", "rejected"].includes(status)) {
    return { error: "Routing cannot resolve, close, or reject a ticket. Use the ticket status action." };
  }

  const { data: currentTicket, error: ticketError } = await supabase.from("tickets")
    .select("service_team_id, ccg_request_type, status").eq("id", ticketId).maybeSingle();
  if (ticketError) return { error: ticketError.message };
  if (!currentTicket) return { error: "You cannot access this ticket." };
  if (["resolved", "closed"].includes(currentTicket.status)) {
    return { error: "This ticket is complete. The requester must reopen it before it can be routed." };
  }
  if (actor.profile.user_side === "employee" && actor.profile.service_team_id !== currentTicket.service_team_id) {
    return { error: "You can only assign tickets for your service team." };
  }

  if (assignedTo) {
    const { data: assignee } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", assignedTo)
      .eq("user_side", "employee")
      .eq("status", "active")
      .eq("service_team_id", currentTicket.service_team_id)
      .maybeSingle();

    if (!assignee) return { error: "Choose an active employee as the assignee." };
    if (currentTicket.ccg_request_type && !(await hasCcgWorkflowRole(supabase, assignedTo))) {
      return { error: "Choose an active CCG Personnel member or Coordinator for this request." };
    }
  }

  const { data, error } = await supabase
    .from("tickets")
    .update({
      priority,
      impact,
      urgency,
      assigned_to: assignedTo,
      status,
      resolved_at: status === "resolved" ? new Date().toISOString() : null,
      priority_reviewed_at: new Date().toISOString(),
      priority_reviewed_by: user.id
    })
    .eq("id", ticketId)
    .select("id")
    .maybeSingle();

  if (error) return { error: error.message };
  if (!data) return { error: "You do not have permission to route this ticket." };

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/queue");
  revalidatePath("/inbox");
  revalidatePath("/tickets");
  revalidatePath("/dashboard");
  revalidatePath("/cost-control");
  return { success: "Ticket routing and assignment saved." };
}

export async function claimTeamTicket(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to claim a ticket." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "employee" || !actor.profile.service_team_id) {
    return { error: "Only service providers with a team can claim tickets." };
  }

  const ticketId = value(formData, "ticket_id");
  if (!ticketId || !/^\d+$/.test(ticketId) || !Number.isSafeInteger(Number(ticketId))) {
    return { error: "Choose a valid ticket." };
  }
  const { data: claimed, error } = await supabase.rpc("claim_team_ticket", {
    p_ticket_id: Number(ticketId)
  });
  if (error) return { error: error.message };
  if (claimed !== true) {
    return { error: "This ticket is no longer available to claim, or its SLA is not at risk." };
  }

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/inbox");
  revalidatePath("/tickets");
  revalidatePath("/dashboard");
  revalidatePath("/cost-control");
  revalidatePath("/performance");
  return { success: "Ticket assigned to you." };
}

export async function assignAttentionTicket(formData: FormData) {
  const context = await getAdminMutationContext();
  if ("error" in context) return { error: context.error };
  const supabase = await createClient();
  const ticketId = value(formData, "ticket_id");
  const agentId = value(formData, "agent_id");
  if (!ticketId || !/^\d+$/.test(ticketId) || !Number.isSafeInteger(Number(ticketId)) || !isUuid(agentId)) {
    return { error: "Choose a valid ticket and available provider." };
  }
  const { data: ticket, error: ticketError } = await supabase.from("tickets")
    .select("id, service_team_id, assigned_to, status, ccg_request_type")
    .eq("id", Number(ticketId)).maybeSingle();
  if (ticketError || !ticket) return { error: ticketError?.message ?? "Ticket not found." };
  if (["resolved", "closed", "rejected"].includes(ticket.status)) return { error: "Completed tickets cannot be assigned from this list." };
  const [{ data: agent }, { data: availability }, { data: config }, { count: workload }] = await Promise.all([
    context.adminClient.from("profiles").select("id, service_team_id")
      .eq("id", agentId).eq("user_side", "employee").eq("status", "active").maybeSingle(),
    context.adminClient.from("agent_availability").select("status,last_seen_at")
      .eq("user_id", agentId).maybeSingle(),
    context.adminClient.from("ticket_automation_config").select("max_open_tickets").eq("id", true).maybeSingle(),
    context.adminClient.from("tickets").select("id", { count: "exact", head: true })
      .eq("assigned_to", agentId).not("status", "in", "(resolved,closed,rejected)")
  ]);
  if (!agent || agent.service_team_id !== ticket.service_team_id) return { error: "Choose an active provider from this ticket's service team." };
  if (ticket.ccg_request_type && !(await hasCcgWorkflowRole(context.adminClient, agentId))) {
    return { error: "Choose an active CCG Personnel member or Coordinator for this ticket." };
  }
  if (availability?.status !== "available" || !availability.last_seen_at || Date.parse(availability.last_seen_at) < Date.now() - 3 * 60_000) {
    return { error: "That provider is no longer online and available." };
  }
  if ((workload ?? 0) >= (config?.max_open_tickets ?? 10)) return { error: "That provider is already at their workload limit." };

  const nextStatus = ["open", "under_review"].includes(ticket.status) && !ticket.ccg_request_type ? "assigned" : ticket.status;
  const { data: updated, error: updateError } = await supabase.from("tickets")
    .update({ assigned_to: agentId, status: nextStatus })
    .eq("id", Number(ticketId)).select("id").maybeSingle();
  if (updateError || !updated) return { error: updateError?.message ?? "The ticket could not be assigned." };
  const { error: auditError } = await context.adminClient.from("ticket_reassignments").insert({
    ticket_id: Number(ticketId), from_agent_id: ticket.assigned_to, to_agent_id: agentId,
    reason: "Assigned by an administrator from the needs-attention list."
  });
  if (auditError) return { error: `Ticket assigned, but the assignment history could not be recorded: ${auditError.message}` };
  revalidatePath("/dashboard"); revalidatePath("/inbox"); revalidatePath("/tickets"); revalidatePath(`/tickets/${ticketId}`);
  return { success: "Ticket assigned." };
}

export async function setAgentAvailabilityForAdmin(formData: FormData) {
  const context = await getAdminMutationContext();
  if ("error" in context) return { error: context.error };
  const agentId = value(formData, "agent_id");
  const requested = value(formData, "status") as AgentAvailabilityStatus | null;
  if (!isUuid(agentId) || (requested !== "available" && requested !== "offline")) {
    return { error: "Choose a valid provider and availability status." };
  }
  const { data: agent } = await context.adminClient.from("profiles").select("id")
    .eq("id", agentId).eq("user_side", "employee").eq("status", "active").maybeSingle();
  if (!agent) return { error: "Choose an active service provider." };
  const { count: workload } = await context.adminClient.from("tickets").select("id", { count: "exact", head: true })
    .eq("assigned_to", agentId).not("status", "in", "(resolved,closed,rejected)");
  const { data: config } = await context.adminClient.from("ticket_automation_config").select("max_open_tickets").eq("id", true).maybeSingle();
  if (requested === "available" && (workload ?? 0) >= (config?.max_open_tickets ?? 10)) return { error: "This provider has reached the configured workload limit and cannot be marked Available." };
  const { error } = await context.adminClient.from("agent_availability").upsert({
    user_id: agentId, status: requested, last_seen_at: new Date().toISOString(), updated_at: new Date().toISOString()
  });
  if (error) return { error: `Availability could not be updated: ${error.message}` };
  revalidatePath("/dashboard");
  return { success: "Availability updated." };
}

export async function bulkUpdateTickets(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to update tickets." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };

  const ids = Array.from(new Set(formData.getAll("ticket_ids")
    .filter((id): id is string => typeof id === "string" && /^\d+$/.test(id))));
  if (ids.length === 0 || ids.length > 50) return { error: "Select between 1 and 50 tickets." };
  const operation = value(formData, "operation");
  const itSupportProvider = await isItSupportProvider(supabase, actor.profile);
  const patch: { assigned_to?: string | null; status?: TicketStatus; resolved_at?: string | null } = {};

  if (operation === "assign") {
    if (actor.profile.user_side !== "admin" && !itSupportProvider && !actor.roles.includes("Coordinator")) {
      return { error: "Only Coordinators or administrators can bulk assign tickets." };
    }
    const assigneeId = value(formData, "assigned_to");
    if (assigneeId) {
      const { data: currentTickets, error: ticketsError } = await supabase.from("tickets")
        .select("id, service_team_id, ccg_request_type").in("id", ids);
      if (ticketsError) return { error: ticketsError.message };
      if ((currentTickets ?? []).length !== ids.length) return { error: "Some selected tickets are unavailable to you." };
      const teamIds = new Set((currentTickets ?? []).map((ticket) => ticket.service_team_id));
      if (teamIds.size !== 1 || teamIds.has(null)) return { error: "Assign tickets from one service team at a time." };
      const serviceTeamId = [...teamIds][0];
      if (actor.profile.user_side === "employee" && actor.profile.service_team_id !== serviceTeamId) {
        return { error: "You can only assign tickets for your service team." };
      }
      const { data: assignee } = await supabase.from("profiles").select("id")
        .eq("id", assigneeId).eq("user_side", "employee").eq("status", "active")
        .eq("service_team_id", serviceTeamId).maybeSingle();
      if (!assignee) return { error: "Choose an active employee as the assignee." };
      if ((currentTickets ?? []).some((ticket) => ticket.ccg_request_type) && !(await hasCcgWorkflowRole(supabase, assigneeId))) {
        return { error: "CCG tickets can only be assigned to CCG Personnel or Coordinators." };
      }
    }
    patch.assigned_to = assigneeId;
  } else if (operation === "status") {
    if (actor.profile.user_side !== "admin" && !itSupportProvider && !actor.roles.includes("Personnel")) {
      return { error: "Only Personnel or administrators can bulk update status." };
    }
    const status = value(formData, "status");
    if (!status || !["under_review", "assigned", "in_progress", "waiting_for_info", "resolved"].includes(status)) {
      return { error: "Choose a supported active ticket status." };
    }
    patch.status = status as TicketStatus;
    patch.resolved_at = status === "resolved" ? new Date().toISOString() : null;
  } else return { error: "Choose an assignment or status action." };

  const { data: selectedTickets, error: selectedTicketsError } = await supabase
    .from("tickets").select("id, status").in("id", ids);
  if (selectedTicketsError) return { error: selectedTicketsError.message };
  if ((selectedTickets ?? []).length !== ids.length) return { error: "Some selected tickets are unavailable to you." };
  if ((selectedTickets ?? []).some((ticket) => ["resolved", "closed"].includes(ticket.status))) {
    return { error: "Completed tickets must be reopened by their requester before they can be updated." };
  }

  const { data, error } = await supabase.from("tickets").update(patch).in("id", ids).select("id");
  if (error) return { error: error.message };
  if ((data ?? []).length !== ids.length) return { error: `Updated ${data?.length ?? 0} of ${ids.length} selected tickets. Some may be outside your permissions.` };
  revalidatePath("/inbox");
  revalidatePath("/tickets");
  revalidatePath("/queue");
  revalidatePath("/dashboard");
  return { success: `Updated ${ids.length} tickets.` };
}

export async function saveTicketSlaPolicies(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in as an administrator to manage SLA targets." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "admin") return { error: "Only administrators can manage SLA targets." };

  const priorityGroups = ["high", "standard"] as const;
  const policies = priorityGroups.map((priority_group) => {
    const response = Number(value(formData, `response_${priority_group}`));
    const resolution = Number(value(formData, `resolution_${priority_group}`));
    return { priority_group, first_response_business_days: response, resolution_business_days: resolution, updated_at: new Date().toISOString() };
  });
  if (policies.some((policy) => !Number.isInteger(policy.first_response_business_days) || policy.first_response_business_days < 1 || policy.first_response_business_days > 365 || !Number.isInteger(policy.resolution_business_days) || policy.resolution_business_days < 1 || policy.resolution_business_days > 365)) {
    return { error: "Enter whole business-day targets between 1 and 365 for both priority groups." };
  }
  const { error } = await supabase.from("ticket_sla_policies").upsert(policies, { onConflict: "priority_group" });
  if (error) return { error: error.message };
  revalidatePath("/admin/sla");
  revalidatePath("/inbox");
  return { success: "SLA targets saved." };
}

export async function saveTicketSlaHoliday(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in as an administrator to manage SLA holidays." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "admin") return { error: "Only administrators can manage SLA holidays." };

  const holidayDate = value(formData, "holiday_date");
  const name = value(formData, "name");
  const parsedDate = holidayDate && /^\d{4}-\d{2}-\d{2}$/.test(holidayDate)
    ? new Date(`${holidayDate}T00:00:00Z`)
    : null;
  if (!parsedDate || !Number.isFinite(parsedDate.getTime())
    || parsedDate.toISOString().slice(0, 10) !== holidayDate
    || !name || name.length > 120) {
    return { error: "Enter a valid holiday date and a name up to 120 characters." };
  }

  const { error } = await supabase.from("ticket_sla_holidays")
    .upsert({ holiday_date: holidayDate, name }, { onConflict: "holiday_date" });
  if (error) return { error: `SLA holiday could not be saved: ${error.message}` };

  revalidatePath("/admin/sla");
  revalidatePath("/dashboard");
  revalidatePath("/tickets");
  revalidatePath("/assigned");
  revalidatePath("/queue");
  revalidatePath("/inbox");
  revalidatePath("/overdue");
  revalidatePath("/reports");
  revalidatePath("/performance");
  revalidatePath("/cost-control");
  revalidatePath("/it-support");
  revalidatePath("/api/ticket-report.csv");
  return { success: "SLA holiday saved." };
}

export async function deleteTicketSlaHoliday(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in as an administrator to manage SLA holidays." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "admin") return { error: "Only administrators can manage SLA holidays." };

  const holidayDate = value(formData, "holiday_date");
  const parsedDate = holidayDate && /^\d{4}-\d{2}-\d{2}$/.test(holidayDate)
    ? new Date(`${holidayDate}T00:00:00Z`)
    : null;
  if (!parsedDate || !Number.isFinite(parsedDate.getTime())
    || parsedDate.toISOString().slice(0, 10) !== holidayDate) {
    return { error: "Choose a valid SLA holiday date." };
  }

  const { error } = await supabase.from("ticket_sla_holidays").delete().eq("holiday_date", holidayDate);
  if (error) return { error: `SLA holiday could not be removed: ${error.message}` };

  revalidatePath("/admin/sla");
  revalidatePath("/dashboard");
  revalidatePath("/tickets");
  revalidatePath("/assigned");
  revalidatePath("/queue");
  revalidatePath("/inbox");
  revalidatePath("/overdue");
  revalidatePath("/reports");
  revalidatePath("/performance");
  revalidatePath("/cost-control");
  revalidatePath("/it-support");
  revalidatePath("/api/ticket-report.csv");
  return { success: "SLA holiday removed." };
}

export async function saveCcgBusinessHoliday(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in as an administrator to manage holidays." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "admin") return { error: "Only administrators can manage holidays." };
  const holidayDate = value(formData, "holiday_date");
  const name = value(formData, "name");
  const parsedHolidayDate = holidayDate && /^\d{4}-\d{2}-\d{2}$/.test(holidayDate) ? new Date(`${holidayDate}T00:00:00Z`) : null;
  if (!parsedHolidayDate || !Number.isFinite(parsedHolidayDate.getTime()) || parsedHolidayDate.toISOString().slice(0, 10) !== holidayDate || !name || name.length > 120) {
    return { error: "Enter a valid holiday date and a name up to 120 characters." };
  }
  const { error } = await supabase.from("ccg_business_holidays").upsert({ holiday_date: holidayDate, name }, { onConflict: "holiday_date" });
  if (error) return { error: `Holiday could not be saved: ${error.message}` };
  revalidatePath("/settings");
  return { success: "Holiday saved." };
}

export async function deleteCcgBusinessHoliday(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in as an administrator to manage holidays." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "admin") return { error: "Only administrators can manage holidays." };
  const holidayDate = value(formData, "holiday_date");
  if (!holidayDate || !/^\d{4}-\d{2}-\d{2}$/.test(holidayDate)) return { error: "Choose a valid holiday." };
  const { error } = await supabase.from("ccg_business_holidays").delete().eq("holiday_date", holidayDate);
  if (error) return { error: `Holiday could not be deleted: ${error.message}` };
  revalidatePath("/settings");
  return { success: "Holiday removed." };
}

export async function handoffTicket(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to hand off this ticket." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };
  if (actor.profile.user_side !== "admin" && !actor.roles.includes("Coordinator")) {
    return { error: "Only Coordinators or administrators can hand off tickets." };
  }
  const ticketId = value(formData, "ticket_id");
  const assignedTo = value(formData, "assigned_to");
  const note = value(formData, "note");
  if (!ticketId || !/^\d+$/.test(ticketId)) return { error: "Choose a valid ticket." };
  if (!note || note.length < 5 || note.length > 2000) return { error: "Handoff notes must be between 5 and 2,000 characters." };
  const { error } = await supabase.rpc("create_ticket_handoff", {
    p_ticket_id: Number(ticketId),
    p_assigned_to: assignedTo,
    p_note: note
  });
  if (error) return { error: error.message };
  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/inbox");
  revalidatePath("/tickets");
  revalidatePath("/dashboard");
  return { success: "Ticket handed off with a staff-only note." };
}

export async function markNotificationRead(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to update notifications." };

  const notificationId = value(formData, "notification_id");
  if (!notificationId || !/^\d+$/.test(notificationId)) {
    return { error: "Choose a valid notification." };
  }

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("user_id", user.id);
  if (error) return { error: `The notification could not be marked as read: ${error.message}` };

  revalidatePath("/notifications");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function markAllNotificationsRead() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to update notifications." };

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", user.id)
    .eq("is_read", false);
  if (error) return { error: `Notifications could not be marked as read: ${error.message}` };

  revalidatePath("/notifications");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function saveNotificationPreferences(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to update notification preferences." };

  const allowedTypes = ["ticket_submitted", "ticket_assigned", "ticket_updated"] as const;
  const enabledTypes = new Set(formData.getAll("enabled_types").filter((item): item is string => typeof item === "string"));
  if ([...enabledTypes].some((type) => !allowedTypes.includes(type as typeof allowedTypes[number]))) {
    return { error: "One or more notification options are invalid." };
  }

  const { error } = await supabase.from("notification_preferences").upsert(
    allowedTypes.map((notification_type) => ({
      user_id: user.id,
      notification_type,
      enabled: enabledTypes.has(notification_type),
      updated_at: new Date().toISOString()
    })),
    { onConflict: "user_id,notification_type" }
  );
  if (error) return { error: `Notification preferences could not be saved: ${error.message}` };

  revalidatePath("/settings");
  revalidatePath("/notifications");
  return { success: "Notification preferences saved." };
}

export async function createFaqDraftFromTicket(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to create an FAQ draft." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error) return { error: actor.error };

  const ticketId = value(formData, "ticket_id");
  if (!ticketId || !/^\d+$/.test(ticketId) || !Number.isSafeInteger(Number(ticketId))) {
    return { error: "Choose a valid ticket." };
  }
  const { data: ticket, error: ticketError } = await supabase
    .from("tickets")
    .select("id, ticket_no, title, status, is_confidential, service_team_id, resolution_notes")
    .eq("id", Number(ticketId))
    .maybeSingle();
  if (ticketError) return { error: ticketError.message };
  if (!ticket) return { error: "You cannot access this ticket." };
  if (!ticket.service_team_id) return { error: "This ticket is not assigned to a service team." };
  if (actor.profile.user_side === "employee" && actor.profile.service_team_id !== ticket.service_team_id) {
    return { error: "You can only turn your own service team’s solutions into FAQs." };
  }
  if (ticket.is_confidential) {
    return { error: "Confidential tickets cannot be converted into shared FAQ articles." };
  }
  if (!["resolved", "closed"].includes(ticket.status)) {
    return { error: "Resolve the ticket before turning its solution into an FAQ draft." };
  }
  const answer = ticket.resolution_notes?.trim();
  if (!answer) return { error: "Add a resolution summary before creating an FAQ draft." };
  if (answer.length > 5000) return { error: "The resolution is longer than an FAQ answer. Shorten it before creating a draft." };

  const { data: team, error: teamError } = await supabase
    .from("service_teams")
    .select("id, slug, is_active")
    .eq("id", ticket.service_team_id)
    .maybeSingle();
  if (teamError) return { error: teamError.message };
  if (!team?.is_active || !["it-support", "cost-control", "software-csr"].includes(team.slug)) {
    return { error: "This service team is not enabled to manage FAQs." };
  }

  const { data: existing, error: existingError } = await supabase
    .from("faq_entries")
    .select("id")
    .eq("source_ticket_id", Number(ticketId))
    .maybeSingle();
  if (existingError) return { error: existingError.message };
  if (existing) {
    return { success: "An FAQ draft already exists for this ticket. Open FAQ management to review it.", faqId: existing.id };
  }

  const title = ticket.title.trim();
  const question = title.endsWith("?") ? title : `How can I resolve ${title}?`;
  const { data: faq, error } = await supabase
    .from("faq_entries")
    .insert({
      question,
      answer,
      display_order: 0,
      is_published: false,
      service_team_id: team.id,
      source_ticket_id: Number(ticketId)
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return { error: "An FAQ draft for this ticket already exists. Open FAQ management to review it." };
    return { error: `FAQ draft could not be created: ${error.message}` };
  }

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/faqs");
  revalidatePath("/admin/faqs");
  return { success: "Unpublished FAQ draft created. Review it in FAQ management before publishing.", faqId: faq.id };
}

export async function saveFaq(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to manage FAQs." };

  const { data: actor } = await supabase
    .from("profiles")
    .select("user_side, status, service_team_id")
    .eq("id", user.id)
    .maybeSingle();
  if (!actor || actor.status !== "active") return { error: "An active account is required to manage FAQs." };
  let serviceTeamId: number | null = null;
  if (actor.user_side === "employee") {
    if (!actor.service_team_id) return { error: "Your account is not assigned to an FAQ-enabled service team." };
    const { data: team } = await supabase.from("service_teams")
      .select("id").eq("id", actor.service_team_id).eq("is_active", true)
      .in("slug", ["it-support", "cost-control", "software-csr"]).maybeSingle();
    if (!team) return { error: "Only IT Support, Cost Control Group, and Software CSR providers can manage FAQs." };
    serviceTeamId = team.id;
  } else if (actor.user_side !== "admin") {
    return { error: "Only administrators and FAQ-enabled service team providers can manage FAQs." };
  }

  const id = value(formData, "faq_id");
  const question = value(formData, "question");
  const answer = value(formData, "answer");
  const displayOrderRaw = value(formData, "display_order") ?? "0";
  const displayOrder = Number(displayOrderRaw);
  if ((id && !/^\d+$/.test(id)) || !question || !answer) {
    return { error: "Enter a question and answer." };
  }
  if (question.length > 300 || answer.length > 5000) {
    return { error: "Questions are limited to 300 characters and answers to 5000 characters." };
  }
  if (!Number.isInteger(displayOrder) || displayOrder < 0 || displayOrder > 10000) {
    return { error: "Display order must be a whole number from 0 to 10000." };
  }

  const entry = {
    question,
    answer,
    display_order: displayOrder,
    is_published: formData.get("is_published") === "on"
  };
  let result;
  if (id) {
    let query = supabase.from("faq_entries").update(entry).eq("id", Number(id));
    if (serviceTeamId !== null) query = query.eq("service_team_id", serviceTeamId);
    result = await query.select("id").maybeSingle();
  } else {
    result = await supabase.from("faq_entries").insert({ ...entry, service_team_id: serviceTeamId }).select("id").single();
  }

  if (result.error) return { error: `FAQ could not be saved: ${result.error.message}` };
  if (!result.data) return { error: "The FAQ was not found or could not be saved." };

  revalidatePath("/faqs");
  revalidatePath("/admin/faqs");
  return { success: id ? "FAQ updated." : "FAQ added." };
}

export async function deleteFaq(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to manage FAQs." };

  const { data: actor } = await supabase
    .from("profiles")
    .select("user_side, status, service_team_id")
    .eq("id", user.id)
    .maybeSingle();
  if (!actor || actor.status !== "active") return { error: "An active account is required to manage FAQs." };
  let serviceTeamId: number | null = null;
  if (actor.user_side === "employee") {
    if (!actor.service_team_id) return { error: "Your account is not assigned to an FAQ-enabled service team." };
    const { data: team } = await supabase.from("service_teams")
      .select("id").eq("id", actor.service_team_id).eq("is_active", true)
      .in("slug", ["it-support", "cost-control", "software-csr"]).maybeSingle();
    if (!team) return { error: "Only IT Support, Cost Control Group, and Software CSR providers can manage FAQs." };
    serviceTeamId = team.id;
  } else if (actor.user_side !== "admin") {
    return { error: "Only administrators and FAQ-enabled service team providers can manage FAQs." };
  }

  const id = value(formData, "faq_id");
  if (!id || !/^\d+$/.test(id)) return { error: "Choose a valid FAQ." };

  let query = supabase.from("faq_entries").delete().eq("id", Number(id));
  if (serviceTeamId !== null) query = query.eq("service_team_id", serviceTeamId);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) return { error: `FAQ could not be deleted: ${error.message}` };
  if (!data) return { error: "The FAQ was not found or could not be deleted." };

  revalidatePath("/faqs");
  revalidatePath("/admin/faqs");
  return { success: "FAQ deleted." };
}

export async function setAgentAvailability(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to update availability." };
  const actor = await getActiveTicketActor(supabase, user.id);
  if (actor.error || actor.profile.user_side !== "employee") return { error: actor.error ?? "Only service providers can update availability." };
  const requested = value(formData, "status");
  if (requested) return { error: "Online status is managed automatically when you sign in and out." };
  const { data, error } = await supabase.rpc("set_agent_availability", { p_status: null });
  if (error) return { error: `Availability could not be updated: ${error.message}` };
  revalidatePath("/dashboard");
  revalidatePath("/inbox");
  revalidatePath("/tickets");
  revalidatePath("/workload");
  return { success: data as string };
}

export async function saveAsset(formData: FormData) {
  const context = await getStaffMutationContext();
  if (!context.ok) return { error: context.error };
  const propertyNumber = value(formData, "property_number");
  const name = value(formData, "name");
  const description = value(formData, "description");
  const purchased = value(formData, "date_purchased");
  const assigned = value(formData, "assigned_to");
  const assetType = value(formData, "asset_type") ?? "other";
  const brand = value(formData, "brand");
  const model = value(formData, "model");
  const location = value(formData, "cubicle_or_location");
  const departmentInput = value(formData, "department_id");
  const status = value(formData, "status") ?? "active";
  if (!propertyNumber || propertyNumber.length > 80 || !name || name.length > 200 || (description?.length ?? 0) > 2000
    || (brand?.length ?? 0) > 120 || (model?.length ?? 0) > 120 || (location?.length ?? 0) > 160) {
    return { error: "Enter a property number and name; keep descriptions under 2,000 characters and brand, model, and location under 160 characters." };
  }
  if (purchased && !/^\d{4}-\d{2}-\d{2}$/.test(purchased)) return { error: "Enter a valid purchase date." };
  if (status !== "active" && status !== "maintenance" && status !== "retired") return { error: "Choose a valid asset status." };
  if (!["pc", "laptop", "printer", "monitor", "peripheral", "other"].includes(assetType)) return { error: "Choose a valid asset type." };
  if (assigned && !isUuid(assigned)) return { error: "Choose a valid user." };
  if (departmentInput && !/^\d+$/.test(departmentInput)) return { error: "Choose a valid requester department." };
  const assetId = value(formData, "asset_id");
  if (assetId && !/^\d+$/.test(assetId)) return { error: "Choose a valid asset to update." };
  if (assigned) {
    const { data: assignedUser, error } = await context.adminClient.from("profiles").select("id").eq("id", assigned).eq("user_side", "client").eq("status", "active").maybeSingle();
    if (error || !assignedUser) return { error: "Assets can only be assigned to active end-user accounts." };
  }
  const departmentId = departmentInput ? Number(departmentInput) : null;
  if (departmentId) {
    const { data: department, error } = await context.adminClient.from("requester_departments")
      .select("id").eq("id", departmentId).eq("is_active", true).maybeSingle();
    if (error || !department) return { error: "Choose an active requester department for this asset." };
  }
  if (purchased && (!Number.isFinite(Date.parse(`${purchased}T00:00:00Z`)) || new Date(`${purchased}T00:00:00Z`).toISOString().slice(0, 10) !== purchased)) return { error: "Enter a valid purchase date." };
  const payload = {
    property_number: propertyNumber,
    name,
    description,
    asset_type: assetType,
    brand,
    model,
    date_purchased: purchased,
    assigned_to: assigned,
    cubicle_or_location: location,
    department_id: departmentId,
    status,
    updated_at: new Date().toISOString()
  };
  const query = assetId && /^\d+$/.test(assetId)
    ? context.adminClient.from("assets").update(payload).eq("id", Number(assetId))
    : context.adminClient.from("assets").insert(payload);
  const { error } = await query;
  if (error) return { error: `Asset could not be saved: ${error.message}` };
  revalidatePath("/admin/users");
  revalidatePath("/assets");
  return { success: "Asset saved." };
}

export async function saveRequesterDepartment(formData: FormData) {
  const context = await getAdminMutationContext();
  if (context.error || !context.adminClient) return { error: context.error ?? "Administrator access is unavailable." };
  const name = value(formData, "name");
  const code = value(formData, "code");
  const departmentId = value(formData, "department_id");
  const activeValue = value(formData, "is_active") ?? "true";
  if (!name || name.length > 120) return { error: "Enter a requester department name up to 120 characters." };
  if (code && !/^[a-zA-Z0-9_-]{1,30}$/.test(code)) return { error: "Department codes may contain only letters, numbers, underscores, and hyphens (up to 30 characters)." };
  if (activeValue !== "true" && activeValue !== "false") return { error: "Choose whether this department is active." };
  if (departmentId && !/^\d+$/.test(departmentId)) return { error: "Choose a valid requester department to update." };

  const payload = {
    name,
    code: code?.toUpperCase() ?? null,
    is_active: activeValue === "true",
    updated_at: new Date().toISOString()
  };
  const result = departmentId
    ? await context.adminClient.from("requester_departments").update(payload).eq("id", Number(departmentId))
    : await context.adminClient.from("requester_departments").insert(payload);
  if (result.error) return { error: `Requester department could not be saved: ${result.error.message}` };
  revalidatePath("/admin/users");
  revalidatePath("/dashboard");
  revalidatePath("/settings");
  revalidatePath("/tickets/new");
  return { success: "Requester department saved." };
}

export async function updateTicketAutomationConfig(formData: FormData) {
  const context = await getAdminMutationContext();
  if ("error" in context) return { error: context.error };
  const maxOpen = Number(value(formData, "max_open_tickets"));
  const repeatThreshold = Number(value(formData, "repeat_threshold"));
  const repeatMatchWindowDays = Number(value(formData, "repeat_match_window_days"));
  const firstResponseHours = Number(value(formData, "first_response_hours"));
  const averageResolutionHours = Number(value(formData, "average_resolution_hours"));
  const slaCompliancePercent = Number(value(formData, "sla_compliance_percent"));
  const overdueTarget = Number(value(formData, "overdue_count"));
  const repeatPercent = Number(value(formData, "repeat_percent"));
  const ticketsPerAgent = Number(value(formData, "tickets_per_agent"));
  const backlogTarget = Number(value(formData, "backlog_count"));
  if (!Number.isInteger(maxOpen) || maxOpen < 1 || maxOpen > 1000 || !Number.isInteger(repeatThreshold) || repeatThreshold < 2 || repeatThreshold > 100
    || !Number.isInteger(repeatMatchWindowDays) || repeatMatchWindowDays < 1 || repeatMatchWindowDays > 365) {
    return { error: "Enter valid workload, repeat threshold, and repeat matching window (1–365 days)." };
  }
  if (!Number.isFinite(firstResponseHours) || firstResponseHours <= 0 || firstResponseHours > 10000
    || !Number.isFinite(averageResolutionHours) || averageResolutionHours <= 0 || averageResolutionHours > 10000
    || !Number.isFinite(slaCompliancePercent) || slaCompliancePercent < 0 || slaCompliancePercent > 100
    || !Number.isInteger(overdueTarget) || overdueTarget < 0
    || !Number.isFinite(repeatPercent) || repeatPercent < 0 || repeatPercent > 100
    || !Number.isFinite(ticketsPerAgent) || ticketsPerAgent < 0 || ticketsPerAgent > 10000
    || !Number.isInteger(backlogTarget) || backlogTarget < 0) {
    return { error: "Enter valid KPI targets: positive response/resolution hours, percentages from 0–100, and non-negative ticket counts." };
  }
  const { error } = await context.adminClient.from("ticket_automation_config").update({
    max_open_tickets: maxOpen,
    repeat_threshold: repeatThreshold,
    repeat_match_window_days: repeatMatchWindowDays,
    updated_at: new Date().toISOString()
  }).eq("id", true);
  if (error) return { error: `Settings could not be saved: ${error.message}` };
  const { error: targetError } = await context.adminClient.from("ticket_kpi_targets").update({
    first_response_hours: firstResponseHours,
    average_resolution_hours: averageResolutionHours,
    sla_compliance_rate: slaCompliancePercent / 100,
    overdue_count: overdueTarget,
    repeat_rate: repeatPercent / 100,
    tickets_per_agent: ticketsPerAgent,
    backlog_count: backlogTarget,
    updated_at: new Date().toISOString()
  }).eq("id", true);
  if (targetError) return { error: `Automation settings saved, but KPI targets could not be saved: ${targetError.message}` };
  revalidatePath("/admin/users");
  return { success: "Automation settings saved." };
}

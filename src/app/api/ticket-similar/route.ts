import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: claimsResult, error: claimsError } = await supabase.auth.getClaims();
  const claims = claimsResult?.claims;
  if (claimsError || typeof claims?.sub !== "string") {
    return NextResponse.json({ error: "Sign in to check for similar tickets." }, { status: 401, headers: noStore });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: noStore });
  }
  if (!payload || typeof payload !== "object") {
    return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: noStore });
  }

  const body = payload as Record<string, unknown>;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const category = typeof body.service_category === "string" ? body.service_category : null;
  const rawAssetId = body.asset_id;
  const assetId = typeof rawAssetId === "string" && /^\d+$/.test(rawAssetId) ? Number(rawAssetId)
    : typeof rawAssetId === "number" && Number.isSafeInteger(rawAssetId) && rawAssetId > 0 ? rawAssetId : null;
  const ccgRequestType = typeof body.ccg_request_type === "string" ? body.ccg_request_type : null;
  const ccgRequestTypes = Array.isArray(body.ccg_request_types)
    ? body.ccg_request_types.filter((item): item is string => typeof item === "string" && ["unit_rate", "vendor_list", "tor_contracts"].includes(item))
    : ccgRequestType ? [ccgRequestType] : [];
  const teamSlug = body.team_slug === "it-support" || body.team_slug === "cost-control" ? body.team_slug : null;

  if (title.length < 8 || title.length > 200 || description.length > 10000) {
    return NextResponse.json({ tickets: [] }, { headers: noStore });
  }

  const { data, error } = await supabase.rpc("find_similar_open_tickets", {
    p_title: title,
    p_description: description
  });
  if (error) {
    return NextResponse.json({ error: "Similar tickets could not be checked." }, { status: 503, headers: noStore });
  }
  const resolvedQuery = teamSlug === "cost-control"
    ? supabase.rpc("find_similar_resolved_ccg_tickets", {
      p_title: title,
      p_ccg_request_types: ccgRequestTypes,
      p_team_slug: teamSlug
    })
    : supabase.rpc("find_similar_resolved_tickets", {
      p_title: title,
      p_service_category: category,
      p_asset_id: assetId,
      p_ccg_request_type: ccgRequestType,
      p_team_slug: teamSlug
    });
  const { data: resolvedTickets, error: resolvedError } = await resolvedQuery;
  if (resolvedError) {
    return NextResponse.json({ error: "Resolved tickets could not be checked. Apply the latest requester dashboard migration." }, { status: 503, headers: noStore });
  }
  return NextResponse.json({ tickets: data ?? [], resolvedTickets: resolvedTickets ?? [] }, { headers: noStore });
}

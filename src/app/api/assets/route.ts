import { NextResponse } from "next/server";
import { saveAsset } from "@/lib/actions";
import { getAssets, getCurrentContext } from "@/lib/data";

const fields = new Set([
  "asset_id", "property_number", "name", "description", "asset_type", "brand", "model",
  "date_purchased", "assigned_to", "cubicle_or_location", "department_id", "status"
]);

function toFormData(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const formData = new FormData();
  for (const [key, item] of Object.entries(value)) {
    if (!fields.has(key)) return null;
    if (item === null) continue;
    if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
      formData.set(key, String(item));
    } else {
      return null;
    }
  }
  return formData;
}

export async function GET() {
  const { profile } = await getCurrentContext();
  if (!profile || profile.status !== "active") return NextResponse.json({ error: "Sign in to view assets." }, { status: 401 });
  try {
    return NextResponse.json({ assets: await getAssets() }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Assets could not be loaded." }, { status: 503 });
  }
}

async function save(request: Request, update: boolean) {
  const { profile } = await getCurrentContext();
  if (!profile || profile.status !== "active") return NextResponse.json({ error: "Sign in to manage assets." }, { status: 401 });
  if (profile.user_side === "client") return NextResponse.json({ error: "Staff access is required to manage assets." }, { status: 403 });
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const formData = toFormData(payload);
  if (!formData || (update && !formData.has("asset_id")) || (!update && formData.has("asset_id"))) {
    return NextResponse.json({ error: update ? "Provide only supported asset fields and a valid asset_id." : "Provide only supported asset fields; asset_id is only valid for updates." }, { status: 400 });
  }
  try {
    const result = await saveAsset(formData);
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json(result, { status: update ? 200 : 201 });
  } catch {
    return NextResponse.json({ error: "The asset could not be saved." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return save(request, false);
}

export async function PATCH(request: Request) {
  return save(request, true);
}

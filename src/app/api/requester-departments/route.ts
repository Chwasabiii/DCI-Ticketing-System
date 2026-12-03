import { NextResponse } from "next/server";
import { saveRequesterDepartment } from "@/lib/actions";
import { getCurrentContext, getRequesterDepartments } from "@/lib/data";

const fields = new Set(["department_id", "name", "code", "is_active"]);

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
  if (!profile || profile.status !== "active") return NextResponse.json({ error: "Sign in to view requester departments." }, { status: 401 });
  try {
    return NextResponse.json({ departments: await getRequesterDepartments({ includeInactive: profile.user_side !== "client" }) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Requester departments could not be loaded." }, { status: 503 });
  }
}

async function save(request: Request, update: boolean) {
  const { profile } = await getCurrentContext();
  if (!profile || profile.status !== "active") return NextResponse.json({ error: "Sign in to manage requester departments." }, { status: 401 });
  if (profile.user_side !== "admin") return NextResponse.json({ error: "Administrator access is required to manage requester departments." }, { status: 403 });
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const formData = toFormData(payload);
  if (!formData || (update && !formData.has("department_id")) || (!update && formData.has("department_id"))) {
    return NextResponse.json({ error: update ? "Provide only supported department fields and a valid department_id." : "Provide only supported department fields; department_id is only valid for updates." }, { status: 400 });
  }
  try {
    const result = await saveRequesterDepartment(formData);
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json(result, { status: update ? 200 : 201 });
  } catch {
    return NextResponse.json({ error: "The requester department could not be saved." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return save(request, false);
}

export async function PATCH(request: Request) {
  return save(request, true);
}

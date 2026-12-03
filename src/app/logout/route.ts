import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  await supabase.rpc("agent_logout");
  await supabase.auth.signOut();
  redirect("/login");
}

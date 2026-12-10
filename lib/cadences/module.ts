
import type { SupabaseClient } from "@supabase/supabase-js";

import { isOperating } from "@/lib/organization/operante";
import { isModuleEnabled } from "@/lib/installation/modules";

export function cadencesEnabled(settings: unknown): boolean {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return false;
  const value = (settings as { cadencias?: unknown }).cadencias;
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    (value as { enabled?: unknown }).enabled === true;
}


export async function cadencesOn(db: SupabaseClient, orgId: string): Promise<boolean> {
  try {
  if (!(await isModuleEnabled(db, "cadencias"))) return false;
  const { data, error } = await db.from("organizations").select("settings, status").eq("id", orgId).maybeSingle();
  return !error && isOperating(data?.status) && cadencesEnabled(data?.settings);
  } catch { return false; }
}

import type { SupabaseClient } from "@supabase/supabase-js";

export async function enrichCompanyFromBrasilApi(
  _supabase: SupabaseClient,
  _opts: { organizationId: string; companyId: string; cnpj?: string | null },
): Promise<{ status: "completed" | "failed" | "skipped"; error?: string }> {
  return { status: "skipped", error: "Company enrichment disabled" };
}

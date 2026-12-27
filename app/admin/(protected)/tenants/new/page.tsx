import { readAiTemplate } from "@/lib/installation/ai-template-server";
import { isModuleEnabled } from "@/lib/installation/modules";
import { mapPlanValuesFromDb } from "@/lib/billing/db-columns";
import { createAdminClient } from "@/lib/supabase/admin";

import { NewTenantForm, type SelectablePlan } from "./_form";

export const metadata = { title: "New Tenant — Platform Admin" };
export const dynamic = "force-dynamic";

/**
 * When billing is enabled, the form offers active plans (billing spec §9);
 * when disabled, it remains the usual form.
 */
export default async function NewTenantPage() {
  const admin = createAdminClient();
  const billingEnabled = await isModuleEnabled(admin, "cobranca");
  let plans: SelectablePlan[] = [];
  if (billingEnabled) {
    const { data, error } = await admin
      .from("billing_plans")
      .select("id, nome:name, preco_cents:price_cents, moeda:currency, intervalo:billing_interval, trial_dias:trial_days")
      .is("archived_at", null)
      .order("name");
    if (error) throw new Error(`billing plans: read failed (${error.code})`);
    plans = ((data ?? []) as unknown as SelectablePlan[]).map((p) => mapPlanValuesFromDb(p as unknown as Record<string, unknown>) as unknown as SelectablePlan);
  }
  return (
    <NewTenantForm
      cobranca={{ ligada: billingEnabled, planos: plans }}
      moldeDeIa={await templateAiName(admin)}
      agenciasLigado={await isModuleEnabled(admin, "agencias")}
    />
  );
}

/**
 * The active AI template (migration 9096), by name — or `null` when there is
 * no template or the read fails. A failure here does NOT throw, unlike plan reads:
 */
async function templateAiName(admin: ReturnType<typeof createAdminClient>): Promise<{ nome: string } | null> {
  const templateId = await readAiTemplate(admin);
  if (!templateId) return null;
  const { data } = await admin.from("organizations").select("display_name").eq("id", templateId).maybeSingle();
  const displayName = (data as { display_name?: string | null } | null)?.display_name?.trim();
  return displayName ? { nome: displayName } : null;
}

import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import type { OrgMemoryState } from "@/hooks/ai/useOrgMemory";
import { translate } from "@/lib/i18n/dicionario";
import { supportWriteError } from "@/lib/impersonate/support";
import { isoDateInTimeZone } from "@/lib/propostas/data-no-fuso";
import { fusoUtilizavel } from "@/lib/tempo/fusos";
import { limiteDoPesoDaMemoria } from "@/lib/schemas/settings";
import { OrgMemoryClient, type FalhasDeLeitura } from "./_client";

export const dynamic = "force-dynamic";

export default async function OrgMemoryPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const locale = user.idioma;

  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();

  // #4171 — all four reads below used to discard `error` during destructuring.
  const { data: pointer, error: pointerError } = await supabase
    .from("org_memory_pointers")
    .select("version_id")
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();

  let document: OrgMemoryState["document"] = null;
  let activeVersionError = false;
  if (pointer?.version_id) {
    const { data: version, error: versionError } = await supabase
      .from("org_memory_versions")
      .select("id, version_number, content, created_at")
      .eq("id", pointer.version_id)
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();
    if (versionError) {
      activeVersionError = true;
    } else if (version) {
      document = {
        version_id: version.id,
        version_number: version.version_number,
        content: version.content,
        created_at: version.created_at,
      };
    }
  }

  const { data: versionsRaw, error: versionHistoryError } = await supabase
    .from("org_memory_versions")
    .select("id, version_number, created_at")
    .eq("organization_id", activeOrg.orgId)
    .order("version_number", { ascending: false });

  const { data: entriesRaw, error: entriesError } = await supabase
    .from("org_memory_entries")
    .select("id, title, body, source, status, created_at, valid_until")
    .eq("organization_id", activeOrg.orgId)
    .neq("status", "proposed")
    .order("created_at", { ascending: false });

  const { data: org } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  // If the pointer cannot be read, whether a version was published is unknown, not empty.
  const readFailures: FalhasDeLeitura = {
    documento: Boolean(pointerError) || activeVersionError,
    versoes: Boolean(versionHistoryError),
    aprendizados: Boolean(entriesError),
  };

  // Use the same criterion as `definirLimiteDoPesoDaMemoria`, which checks it again.
  const canEditLimit = activeOrg.role === "admin" && supportWriteError(user.support) === null;

  const initialState: OrgMemoryState = {
    document,
    versions: (versionsRaw ?? []) as unknown as OrgMemoryState["versions"],
    entries: (entriesRaw ?? []) as unknown as OrgMemoryState["entries"],
  };

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{translate("AI Memory", locale)}</h1>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Rules and learnings that ALL AI agents in this organization follow in any conversation — this isn't a setting for one specific agent.",
            locale,
          )}
        </p>
      </header>
      <OrgMemoryClient
        initialState={initialState}
        falhasDeLeitura={readFailures}
        hoje={isoDateInTimeZone(new Date(), fusoUtilizavel(activeOrg.timezone))}
        limiteDoAviso={limiteDoPesoDaMemoria(org?.settings)}
        podeEditarOLimite={canEditLimit}
      />
    </div>
  );
}

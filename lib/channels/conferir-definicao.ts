import type { SupabaseClient } from "@supabase/supabase-js";

import { linhaDoEspelho } from "./linha-do-espelho";
import { missingSlots } from "./meta/build-components";
import { bindingState } from "./meta/template-binding";
import { deriveTemplateContract, type TemplateContract } from "./meta/template-contract";

export interface PedidoDeDefinicao {
  organizationId: string;
  channelSessionId: string | null;
  name: string;
  language: string;
  values: Record<string, string>;
}

export async function conferirDefinicao(
  db: SupabaseClient,
  request: PedidoDeDefinicao,
): Promise<TemplateContract | null> {
  if (!request.name || !request.language) {
    throw new Error("template_incompleto: name and language are required in type=template");
  }

  const { data, error } = await linhaDoEspelho(
    db,
    "name, language, status, contract_hash, components, parameter_format",
    request,
  );

  if (error) return null;

  const row = data as {
    name: string;
    language: string;
    status: string;
    contract_hash: string;
    components: unknown;
    parameter_format?: string;
  } | null;

  if (!row) return null;

  const state = bindingState(
    {
      name: request.name,
      language: request.language,
      contractHash: row.contract_hash,
      values: request.values,
    },
    {
      name: row.name,
      language: row.language,
      contractHash: row.contract_hash,
      status: row.status,
    },
  );

  if (state === "not_approved") {
    throw new Error(
      `template_not_approved: "${request.name}" (${request.language}) is ${row.status} — the platform only delivers an APPROVED definition.`,
    );
  }

  const contract = deriveTemplateContract({
    name: row.name,
    language: row.language,
    parameter_format: row.parameter_format,
    components: row.components as Parameters<typeof deriveTemplateContract>[0]["components"],
  });
  const missing = missingSlots(contract, request.values);

  if (missing.length > 0) {
    const names = missing.map((s) => s.key).join(", ");
    throw new Error(
      `template_missing_values: "${request.name}" espera ${missing.length} valor(es) — falta: ${names}`,
    );
  }
  return contract;
}

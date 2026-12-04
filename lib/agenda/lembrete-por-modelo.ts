import type { SupabaseClient } from "@supabase/supabase-js";

import { slotKey } from "@/lib/channels/meta/build-components";
import { renderTemplateBody } from "@/lib/channels/meta/render-template";
import { isStatusSendable } from "@/lib/channels/meta/template-binding";
import { deriveTemplateContract } from "@/lib/channels/meta/template-contract";
import { valorParaParametro } from "@/lib/channels/meta/variaveis-do-fluxo";

export const ORDEM_DAS_VARIAVEIS_DO_LEMBRETE = ["primeiro_nome", "quando", "titulo", "endereco"] as const;

export interface ModeloDoLembrete {
  id: string;
  name: string;
  language: string;
  status: string;
  channel_session_id: string | null;
  parameter_format: string | null;
  components: unknown;
}

function hasBody(components: unknown): boolean {
  return (
    Array.isArray(components) &&
    components.some(
      (c) =>
        c !== null &&
        typeof c === "object" &&
        String((c as { type?: unknown }).type).toUpperCase() === "BODY" &&
        typeof (c as { text?: unknown }).text === "string" &&
        ((c as { text: string }).text.trim().length > 0),
    )
  );
}

export function variaveisQueOLembretePreenche(
  template: Pick<ModeloDoLembrete, "name" | "language" | "parameter_format" | "components">,
): number | null {
  if (!hasBody(template.components)) return null;
  const contract = deriveTemplateContract({
    name: template.name,
    language: template.language,
    ...(template.parameter_format ? { parameter_format: template.parameter_format } : {}),
    components: template.components as never,
  });
  if (contract.slots.length === 0) return 0;
  if (contract.parameterFormat !== "POSITIONAL") return null;
  const numbers = new Set<number>();
  for (const slot of contract.slots) {
    if (slot.address.kind !== "body" || slot.expects !== "text") return null;
    const n = Number(slot.key);
    if (!Number.isInteger(n) || n < 1) return null;
    numbers.add(n);
  }
  const sorted = [...numbers].sort((a, b) => a - b);
  if (sorted.length > ORDEM_DAS_VARIAVEIS_DO_LEMBRETE.length) return null;
  if (sorted.some((n, i) => n !== i + 1)) return null;
  return sorted.length;
}

export function modeloServeAoLembrete(template: ModeloDoLembrete): boolean {
  return isStatusSendable(template.status) && variaveisQueOLembretePreenche(template) !== null;
}

export function valoresDoModeloDoLembrete(
  template: Pick<ModeloDoLembrete, "name" | "language" | "parameter_format" | "components">,
  pieces: Record<string, string>,
): { valores: Record<string, string>; texto: string } | null {
  const howMany = variaveisQueOLembretePreenche(template);
  if (howMany === null) return null;
  const values: Record<string, string> = {};
  for (let n = 1; n <= howMany; n += 1) {
    const value = valorParaParametro(pieces[ORDEM_DAS_VARIAVEIS_DO_LEMBRETE[n - 1]!] ?? "");
    if (!value) return null;
    values[slotKey({ kind: "body" }, String(n))] = value;
  }
  const text = renderTemplateBody(template.components, values, {
    name: template.name,
    language: template.language,
    ...(template.parameter_format ? { parameterFormat: template.parameter_format } : {}),
  });
  return { valores: values, texto: text };
}

const COLUMNS = "id, name, language, status, channel_session_id, parameter_format, components";

export async function lerModeloDoLembrete(
  admin: SupabaseClient,
  org: string,
  templateId: string,
  channelId: string,
): Promise<ModeloDoLembrete | null> {
  const { data, error } = await admin
    .from("meta_templates")
    .select(COLUMNS)
    .eq("organization_id", org)
    .eq("id", templateId)
    .maybeSingle();
  if (error || !data) return null;
  const template = data as ModeloDoLembrete;
  if (template.channel_session_id !== channelId) return null;
  return modeloServeAoLembrete(template) ? template : null;
}

export async function modelosQueOLembreteEnvia(
  db: SupabaseClient,
  org: string,
): Promise<ModeloDoLembrete[]> {
  const { data, error } = await db
    .from("meta_templates")
    .select(COLUMNS)
    .eq("organization_id", org)
    .order("name");
  if (error) throw new Error(error.message);
  return ((data ?? []) as ModeloDoLembrete[]).filter(
    (m) => m.channel_session_id !== null && modeloServeAoLembrete(m),
  );
}

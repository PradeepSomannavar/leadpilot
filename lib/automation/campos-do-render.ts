/** O RÓTULO DA OPÇÃO NO LUGAR DO CÓDIGO (#3605). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { camposDoFunil } from "@/lib/leads/campos-do-funil";
import type { CustomFieldDef } from "@/lib/schemas/settings";

/** Onde o `context` carrega as definições do funil do negócio. */
export const CAMPOS_DO_FUNIL_NO_CONTEXTO = "campos-do-funil";

/** O separador da múltipla escolha. `", "` porque é o que o domínio já usa: */
export const SEPARADOR_DAS_OPCOES = ", ";

/** Uma opção como a lista a guarda — o espelho de `customFieldSchema.options`. */
export interface OpcaoDaLista {
  value: string;
  label: string;
}

/**
 * Pendura no `context` as definições que têm LISTA (as únicas que precisam de
 * tradução). Campo de texto não entra:
 */
export function anexarCamposDoFunil(
  context: Record<string, unknown>,
  campos: readonly CustomFieldDef[],
): void {
  const comLista = campos.filter((campo) => (campo.options?.length ?? 0) > 0);
  if (comLista.length > 0) context[CAMPOS_DO_FUNIL_NO_CONTEXTO] = comLista;
}

/** As opções declaradas para `chave`, ou `null` quando a chave não é lista. */
export function opcoesDoCampoNoContexto(
  context: Record<string, unknown>,
  chave: string,
): readonly OpcaoDaLista[] | null {
  const campos = context[CAMPOS_DO_FUNIL_NO_CONTEXTO];
  if (!Array.isArray(campos)) return null;
  for (const campo of campos) {
    if (!campo || typeof campo !== "object") continue;
    if ((campo as { key?: unknown }).key !== chave) continue;
    const opcoes = (campo as { options?: unknown }).options;
    if (!Array.isArray(opcoes) || opcoes.length === 0) return null;
    // Definição vinda de JSON cru pode trazer lixo: só entra o par string/string.
    const validas = opcoes.filter(
      (opcao): opcao is OpcaoDaLista =>
        !!opcao &&
        typeof opcao === "object" &&
        typeof (opcao as { value?: unknown }).value === "string" &&
        typeof (opcao as { label?: unknown }).label === "string",
    );
    return validas.length > 0 ? validas : null;
  }
  return null;
}

/** O valor como o CLIENTE deve lê-lo: o rótulo da opção, quando existe. */
export function valorComRotulo(
  context: Record<string, unknown>,
  chave: string,
  valor: unknown,
): unknown {
  const opcoes = opcoesDoCampoNoContexto(context, chave);
  if (!opcoes) {
    // Sem definição (contexto não hidratado), a lista continua saindo legível:
    return Array.isArray(valor) ? valor.join(SEPARADOR_DAS_OPCOES) : valor;
  }
  if (Array.isArray(valor)) {
    return valor.map((item) => rotuloDeUmValor(opcoes, item)).join(SEPARADOR_DAS_OPCOES);
  }
  if (typeof valor !== "string") return valor;
  return rotuloDeUmValor(opcoes, valor);
}

/** O rótulo da opção cujo `value` é exatamente `valor`; sem opção, o valor. */
function rotuloDeUmValor(opcoes: readonly OpcaoDaLista[], valor: unknown): string {
  const texto = typeof valor === "string" ? valor : String(valor ?? "");
  // Comparação EXATA: o card guarda o `value` canônico (`valorCanonico`,
  // lib/leads/campos-pesquisaveis.ts).
  return opcoes.find((opcao) => opcao.value === texto)?.label ?? texto;
}

/** O `pipeline_id` e o `custom_fields` que o `context.lead` precisa ter. */
interface LeadDoContexto {
  pipeline_id?: unknown;
  custom_fields?: unknown;
}

/**
 * Põe as definições do funil do negócio no `context` — o passo que falta entre
 * "o card guarda `paris-franca`" e "a mensagem diz Paris".
 */
export async function hidratarCamposDoFunil(
  context: Record<string, unknown>,
  admin: SupabaseClient,
  organizationId: string,
): Promise<void> {
  const lead = context.lead;
  if (!lead || typeof lead !== "object") return;
  const linha = lead as LeadDoContexto;

  const custom = linha.custom_fields;
  if (!custom || typeof custom !== "object" || Array.isArray(custom)) return;
  if (Object.keys(custom as Record<string, unknown>).length === 0) return;

  const pipelineId = typeof linha.pipeline_id === "string" ? linha.pipeline_id : null;
  if (!pipelineId) return;

  const { data } = await admin
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", organizationId)
    .eq("id", pipelineId)
    .maybeSingle();

  const settings = (data as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
  anexarCamposDoFunil(context, camposDoFunil(settings));
}

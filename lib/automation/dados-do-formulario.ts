import type { OrigemDaAbordagem } from "@/lib/agent-engine/agent/abordagem-de-formulario";
/** OS DADOS QUE A IA RECEBE COMO ENTRADA — e de onde eles vêm. */
import type { ActionCtx } from "@/lib/automation/types";
import { camposDoFunil } from "@/lib/leads/campos-do-funil";

export interface DadosParaAbordagem {
  dados: Record<string, string>;
  origem: string | null;
  origemDaAbordagem: OrigemDaAbordagem;
}

/**
 * Do CONTATO, só estes campos entram — e a lista é uma ALLOWLIST, não um mapa
 * de rótulos bonitos.
 */
const CAMPOS_DO_CONTATO: Record<string, string> = {
  name: "Name",
  display_name: "Name",
  phone_number: "Phone",
  email: "Email",
};

function texto(valor: unknown): string | null {
  if (typeof valor === "string" && valor.trim()) return valor.trim();
  if (typeof valor === "number" || typeof valor === "boolean") return String(valor);
  return null;
}

function acrescentar(
  destino: Record<string, string>,
  origem: Record<string, unknown> | null | undefined,
  rotulos?: Map<string, string>,
): void {
  if (!origem) return;
  for (const [chave, valor] of Object.entries(origem)) {
    const v = texto(valor);
    if (v === null) continue;
    // O rótulo cadastrado no funil ("Serviço") diz ao modelo o que o dado é; a
    // chave crua do formulário (`servico`, `campo_7`) não diz.
    const nome = rotulos?.get(chave) ?? chave;
    if (!(nome in destino)) destino[nome] = v;
  }
}

/**
 * `key → label` dos campos cadastrados no funil do lead (Configurações › Funis).
 * Nunca lança:
 */
async function rotulosDoFunil(ctx: ActionCtx, pipelineId: string | undefined): Promise<Map<string, string>> {
  const rotulos = new Map<string, string>();
  if (!pipelineId) return rotulos;
  const { data } = await ctx.admin
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", ctx.organizationId)
    .eq("id", pipelineId)
    .maybeSingle();
  const settings = (data as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
  for (const campo of camposDoFunil(settings)) rotulos.set(campo.key, campo.label);
  return rotulos;
}

/**
 * O contato, pela allowlist. Itera os campos PERMITIDOS, não os presentes —
 * é o que faz uma coluna nova em `contacts` (amanhã) não vazar sozinha para o …
 */
function acrescentarContato(
  destino: Record<string, string>,
  contato: Record<string, unknown> | null | undefined,
): void {
  if (!contato) return;
  for (const [coluna, rotulo] of Object.entries(CAMPOS_DO_CONTATO)) {
    const v = texto(contato[coluna]);
    if (v === null) continue;
    if (!(rotulo in destino)) destino[rotulo] = v;
  }
}

export async function dadosDoFormularioDoContexto(ctx: ActionCtx): Promise<DadosParaAbordagem> {
  const lead = ctx.context.lead as
    | {
        id?: string;
        pipeline_id?: string;
        custom_fields?: Record<string, unknown>;
        source_metadata?: Record<string, unknown>;
      }
    | undefined;
  const contact = ctx.context.contact as
    | { name?: string | null; phone_number?: string | null; email?: string | null }
    | undefined;

  const dados: Record<string, string> = {};
  acrescentarContato(dados, contact as Record<string, unknown> | undefined);
  const rotulos = await rotulosDoFunil(ctx, lead?.pipeline_id);

  if (lead?.id) {
    // A captação mais recente deste lead. `maybeSingle` com limit 1:
    const { data } = await ctx.admin
      .from("webhook_lead_captures")
      .select("fields, utm, source_name, webhook_source_id")
      .eq("organization_id", ctx.organizationId)
      .eq("lead_id", lead.id)
      .order("received_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    const captura = data as
      | {
          fields: Record<string, unknown>;
          utm: Record<string, string>;
          source_name: string;
          webhook_source_id: string | null;
        }
      | null;
    if (captura) {
      const rotulosDaFonte = new Map(rotulos);
      if (captura.webhook_source_id) {
        const { data: fonte } = await ctx.admin
          .from("webhook_sources")
          .select("form_fields")
          .eq("id", captura.webhook_source_id)
          .eq("organization_id", ctx.organizationId)
          .maybeSingle();
        const formFields = (fonte as { form_fields?: unknown } | null)?.form_fields;
        if (Array.isArray(formFields)) {
          for (const field of formFields) {
            if (
              field &&
              typeof field === "object" &&
              typeof (field as { key?: unknown }).key === "string" &&
              typeof (field as { label?: unknown }).label === "string"
            ) {
              rotulosDaFonte.set(
                (field as { key: string }).key,
                (field as { label: string }).label,
              );
            }
          }
        }
      }
      acrescentar(dados, captura.fields, rotulosDaFonte);
      acrescentar(dados, captura.utm);
      return { dados, origem: captura.source_name, origemDaAbordagem: "formulario" };
    }
  }

  acrescentar(dados, lead?.custom_fields, rotulos);
  acrescentar(dados, lead?.source_metadata);
  return { dados, origem: null, origemDaAbordagem: "automacao" };
}

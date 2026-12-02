
import type { SupabaseClient } from "@supabase/supabase-js";

import type { CustomFieldDef } from "@/lib/schemas/settings";
import { camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";
import { opcoesDoCampo, validarValorPesquisavel, valorCanonico } from "@/lib/leads/campos-pesquisaveis";
import { validaPadraoDoCampo } from "@/lib/leads/padrao-do-campo";
import { testaComPrazo } from "@/lib/leads/padrao-do-campo-no-servidor";
import { settingsDoFunil } from "@/lib/leads/campos-exigidos";


export interface CampoLidoNoDocumento {

  campo: string;

  valor: string;

  trecho?: string | null;
}

export type MotivoSemPropostaDeCampo =

  | "negocio_nao_encontrado"

  | "funil_sem_campos"

  | "campo_fora_do_funil"

  | "campo_do_contato"

  | "sem_trecho"

  | "valor_invalido"

  | "fora_da_lista"

  | "fora_do_padrao"

  | "padrao_invalido"

  | "valor_igual_ao_atual"

  | "ja_existe_proposta";

export interface RecusaDeCampoLido {
  campo: string;
  motivo: MotivoSemPropostaDeCampo;
}

export type ResultadoDaPropostaDeCampo =
  | { criada: true; id: string; campo: string; valorProposto: unknown; valorAnterior: unknown }
  | { criada: false; motivo: MotivoSemPropostaDeCampo };


const DEADLINE_DEFAULT_DAYS = 7;


const MAX_VALUE = 2000;




export function valorDoTipoAceitavel(
  field: Pick<CustomFieldDef, "type" | "options" | "allow_new" | "multiple" | "padrao">,
  valueRaw: string,
): { ok: true; valor: unknown } | { ok: false; motivo: MotivoSemPropostaDeCampo } {
  const text = valueRaw.trim();
  if (text === "" || text.length > MAX_VALUE) return { ok: false, motivo: "valor_invalido" };

  const type = field.type;

  if (type === "searchable_select" || type === "select" || type === "multiselect") {


    const items = splitItems(text, type);

    if (type === "searchable_select") {


      const r = validarValorPesquisavel(field, field.multiple === true ? items : items[0]);
      return r.ok ? { ok: true, valor: r.valor } : { ok: false, motivo: "fora_da_lista" };
    }
    if (!field.options || field.options.length === 0) {


      return { ok: false, motivo: "fora_da_lista" };
    }
    const options = opcoesDoCampo(field);
    const canonicalItems: string[] = [];
    for (const item of items) {
      const canonical = valorCanonico(options, item);
      if (canonical === null) return { ok: false, motivo: "fora_da_lista" };
      if (!canonicalItems.includes(canonical)) canonicalItems.push(canonical);
    }
    return { ok: true, valor: type === "multiselect" ? canonicalItems : canonicalItems[0] };
  }

  if (type === "date") {

    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!m) return { ok: false, motivo: "valor_invalido" };
    const [, a, mo, d] = m;
    const year = Number(a);
    const month = Number(mo);
    const day = Number(d);
    const data = new Date(Date.UTC(year, month - 1, day));
    const exists =
      data.getUTCFullYear() === year && data.getUTCMonth() === month - 1 && data.getUTCDate() === day;
    return exists ? { ok: true, valor: text } : { ok: false, motivo: "valor_invalido" };
  }

  if (type === "number" || type === "currency") {


    const clean = text.replace(/^[^\d.,-]+|[^\d.,-]+$/g, "").replace(/\s/g, "");
    if (clean === "") return { ok: false, motivo: "valor_invalido" };
    const n = Number(clean.replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
    if (!Number.isFinite(n)) return { ok: false, motivo: "valor_invalido" };
    return { ok: true, valor: n };
  }

  if (type === "boolean") {
    const t = text.toLowerCase();
    if (["true", "sim", "s", "1", "verdadeiro", "yes"].includes(t)) return { ok: true, valor: true };
    if (["false", "não", "nao", "n", "0", "falso", "no"].includes(t)) return { ok: true, valor: false };
    return { ok: false, motivo: "valor_invalido" };
  }

  if (type === "email") {

    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)
      ? { ok: true, valor: text }
      : { ok: false, motivo: "valor_invalido" };
  }

  if (type === "phone") {
    const digits = text.replace(/\D/g, "");
    return digits.length >= 8 && digits.length <= 15
      ? { ok: true, valor: text }
      : { ok: false, motivo: "valor_invalido" };
  }

  if (type === "url") {
    return /^https?:\/\/\S+$/.test(text)
      ? { ok: true, valor: text }
      : { ok: false, motivo: "valor_invalido" };
  }

  if (type === "file") {


    return { ok: false, motivo: "valor_invalido" };
  }



  return { ok: true, valor: text };
}


function splitItems(text: string, type: CustomFieldDef["type"]): string[] {
  if (type !== "multiselect") return [text];
  return text
    .split(",")
    .map((i) => i.trim())
    .filter((i) => i.length > 0);
}


export function confereCampoLido(
  field: CustomFieldDef,
  valueRaw: string | number,
  check = testaComPrazo,
): { ok: true; valor: unknown } | { ok: false; motivo: MotivoSemPropostaDeCampo } {


  const shape: ReturnType<typeof valorDoTipoAceitavel> =
    typeof valueRaw === "number" && (field.type === "number" || field.type === "currency")
      ? Number.isFinite(valueRaw)
        ? { ok: true, valor: valueRaw }
        : { ok: false, motivo: "valor_invalido" }
      : valorDoTipoAceitavel(field, String(valueRaw));
  if (!shape.ok) return shape;
  const verdict = validaPadraoDoCampo(field, shape.valor, check);
  if (!verdict.ok) return { ok: false, motivo: verdict.motivo };
  return shape;
}


function fieldsStored(customFields: unknown): Record<string, unknown> {
  return customFields && typeof customFields === "object" && !Array.isArray(customFields)
    ? (customFields as Record<string, unknown>)
    : {};
}


function sameValue(current: unknown, proposed: unknown): boolean {
  if (typeof current === "string" && typeof proposed === "string") return current.trim() === proposed.trim();
  return current === proposed;
}



export interface DadosDaPropostaDeCampos {
  organizationId: string;
  leadId: string;

  campos: readonly CampoLidoNoDocumento[];

  attachmentId?: string | null;

  agentId?: string | null;

  conversationId?: string | null;

  diasDePrazo?: number;
}

export interface ResultadoDoLoteDeCampos {

  criadas: Array<{ id: string; campo: string; valorProposto: unknown; valorAnterior: unknown }>;

  recusadas: RecusaDeCampoLido[];
}

interface PipelineDefinitions {

  todos: CustomFieldDef[];

  doNegocio: CustomFieldDef[];
}


export async function proporCamposDoNegocio(
  db: SupabaseClient,
  data: DadosDaPropostaDeCampos,
): Promise<ResultadoDoLoteDeCampos> {
  const r: ResultadoDoLoteDeCampos = { criadas: [], recusadas: [] };
  if (data.campos.length === 0) return r;

  const { data: lead, error: errorLead } = await db
    .from("crm_leads")
    .select("id, pipeline_id, custom_fields")
    .eq("organization_id", data.organizationId)
    .eq("id", data.leadId)
    .maybeSingle();

  if (errorLead) {
    for (const c of data.campos) r.recusadas.push({ campo: c.campo, motivo: "negocio_nao_encontrado" });
    return r;
  }
  if (!lead) {
    for (const c of data.campos) r.recusadas.push({ campo: c.campo, motivo: "negocio_nao_encontrado" });
    return r;
  }

  const settings = await settingsDoFunil(db, (lead as { pipeline_id?: string | null }).pipeline_id);
  if (settings === null) {


    for (const c of data.campos) r.recusadas.push({ campo: c.campo.trim(), motivo: "funil_sem_campos" });
    return r;
  }
  const definitions = definitionsOfPipeline(settings);
  const stored = fieldsStored((lead as { custom_fields?: unknown }).custom_fields);


  const seenItems = new Set<string>();

  for (const read of data.campos) {
    const key = read.campo.trim();
    if (seenItems.has(key)) {
      r.recusadas.push({ campo: key, motivo: "ja_existe_proposta" });
      continue;
    }
    seenItems.add(key);

    const def = definitions.doNegocio.find((c) => c.key === key);
    if (!def) {

      const isOfContact = definitions.todos.some((c) => c.key === key);
      r.recusadas.push({ campo: key, motivo: isOfContact ? "campo_do_contato" : "campo_fora_do_funil" });
      continue;
    }



    if (!read.trecho || read.trecho.trim() === "") {
      r.recusadas.push({ campo: key, motivo: "sem_trecho" });
      continue;
    }

    const verdict = confereCampoLido(def, read.valor);
    if (!verdict.ok) {
      r.recusadas.push({ campo: key, motivo: verdict.motivo });
      continue;
    }

    const valuePrevious = stored[key] ?? null;
    if (sameValue(valuePrevious, verdict.valor)) {
      r.recusadas.push({ campo: key, motivo: "valor_igual_ao_atual" });
      continue;
    }

    const expiresIn = new Date(
      Date.now() + (data.diasDePrazo ?? DEADLINE_DEFAULT_DAYS) * 24 * 3600_000,
    ).toISOString();



    const excerpt = read.trecho.trim().slice(0, 500);


    const createProposal = () =>
      db
        .from("lead_field_proposals")
        .insert({
          organization_id: data.organizationId,
          lead_id: data.leadId,
          campo: key,
          valor_proposto: verdict.valor,
          valor_anterior: valuePrevious,
          trecho: excerpt,
          attachment_id: data.attachmentId ?? null,
          proposed_by_agent_id: data.agentId ?? null,
          conversation_id: data.conversationId ?? null,
          expires_at: expiresIn,
        })
        .select("id")
        .single();

    let { data: created, error } = await createProposal();


    if (error && (error as { code?: string }).code === "23505") {
      const released = await encerraVencidaDoCampo(db, data, key, new Date());
      if (released) ({ data: created, error } = await createProposal());
    }

    if (error) {


      if ((error as { code?: string }).code === "23505") {
        r.recusadas.push({ campo: key, motivo: "ja_existe_proposta" });
        continue;
      }


      r.recusadas.push({ campo: key, motivo: "negocio_nao_encontrado" });
      continue;
    }

    r.criadas.push({
      id: (created as { id: string }).id,
      campo: key,
      valorProposto: verdict.valor,
      valorAnterior: valuePrevious,
    });
  }

  return r;
}


function definitionsOfPipeline(settings: unknown): PipelineDefinitions {
  const all = camposDoFunil(
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : null,
  );
  return { todos: all, doNegocio: camposPorEscopo(all, "negocio") };
}




export function propostaVencida(
  proposal: { expires_at?: string | null },
  now: Date = new Date(),
): boolean {
  if (!proposal.expires_at) return false;
  const when = Date.parse(proposal.expires_at);


  if (!Number.isFinite(when)) return false;
  return when <= now.getTime();
}


export async function encerraVencidaDoCampo(
  db: SupabaseClient,
  data: Pick<DadosDaPropostaDeCampos, "organizationId" | "leadId">,
  field: string,
  now: Date,
): Promise<boolean> {
  const { data: live, error } = await db
    .from("lead_field_proposals")
    .select("id, expires_at, status")
    .eq("organization_id", data.organizationId)
    .eq("lead_id", data.leadId)
    .eq("campo", field)
    .eq("status", "pending")
    .maybeSingle();

  if (error || !live) return false;
  const row = live as { id: string; expires_at?: string | null; status?: string };
  if (row.status !== "pending" || !propostaVencida(row, now)) return false;

  const { data: closed } = await db
    .from("lead_field_proposals")
    .update({ status: "expired", decided_at: now.toISOString() })
    .eq("id", row.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  return Boolean(closed);
}

export interface ResultadoDoVencimentoDeCampos {
  vencidas: number;
}


export async function vencePropostasDeCampo(
  db: SupabaseClient,
  organizationId: string,
  now: Date,
): Promise<ResultadoDoVencimentoDeCampos> {
  const { data, error } = await db
    .from("lead_field_proposals")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .lt("expires_at", now.toISOString());

  if (error) throw new Error(`vencimento de proposta de campo: ${error.message}`);

  const expiredItems = (data ?? []) as Array<{ id: string }>;
  let closed = 0;

  for (const p of expiredItems) {
    const { error: errorUpdate } = await db
      .from("lead_field_proposals")
      .update({ status: "expired", decided_at: now.toISOString() })
      .eq("id", p.id)
      // Não atropela quem decidiu no MESMO instante: o `pending` no WHERE é a
      // mesma trava que a rota de decisão usa, do outro lado da corrida.
      .eq("status", "pending");
    if (errorUpdate) continue;
    closed += 1;
  }

  return { vencidas: closed };
}

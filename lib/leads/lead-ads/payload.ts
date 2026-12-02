
import { normalizePhoneBR } from "@/lib/channels/phone-variants";


interface FormField {
  name?: unknown;
  values?: unknown;
}

interface ValueOfLeadgen {
  leadgen_id?: unknown;
  page_id?: unknown;
  form_id?: unknown;
  ad_id?: unknown;
  adgroup_id?: unknown;
  campaign_id?: unknown;
  created_time?: unknown;
  field_data?: unknown;
}

export interface RespostaDoFormulario {

  campo: string;
  valor: string;
}

export interface LeadDoFormulario {

  leadgenId: string;
  pageId: string | null;
  formId: string | null;
  adId: string | null;
  campaignId: string | null;

  criadoEm: number | null;

  entradaEm: number | null;
  nome: string | null;

  telefone: string | null;
  email: string | null;

  respostas: RespostaDoFormulario[];

  campos: Record<string, string>;
}


export type MotivoDoDescarte = "sem_leadgen_id";

export interface LeadDescartado {
  leadgenId: string | null;
  motivo: MotivoDoDescarte;
}

export type LeituraDoLeadAds =
  | { ok: false; motivo: "json_invalido" }
  | { ok: true; leads: LeadDoFormulario[]; descartados: LeadDescartado[] };


const FIELDS_OF_NAME = ["full_name", "nome_completo", "nome", "name"] as const;
const FIELDS_OF_PHONE = [
  "phone_number",
  "telefone",
  "telefone_celular",
  "celular",
  "whatsapp",
  "phone",
] as const;
const FIELDS_OF_EMAIL = ["email", "e_mail", "email_address", "correio_eletronico"] as const;


function keyCanonical(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function seconds(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : null;
}


function valuesOfField(field: FormField): string[] {
  const raw = field.values;
  if (!Array.isArray(raw)) return [];
  const output: string[] = [];
  for (const item of raw) {
    const value = text(item);
    if (value !== null) output.push(value);
  }
  return output;
}

function fieldOfForm(raw: unknown): FormField | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const name = text((raw as FormField).name);
  const hasValues = Array.isArray((raw as FormField).values);
  return name !== null && hasValues ? (raw as FormField) : null;
}


function firstField(
  responses: RespostaDoFormulario[],
  aliases: readonly string[],
): RespostaDoFormulario | null {
  for (const alias of aliases) {
    const found = responses.find((r) => r.campo === alias);
    if (found) return found;
  }
  return null;
}


function twoPartName(responses: RespostaDoFormulario[]): string | null {
  const first = firstField(responses, ["first_name", "nome"]);
  const last = firstField(responses, ["last_name", "sobrenome"]);
  const parts = [first?.valor, last?.valor].filter((p): p is string => Boolean(p));
  return parts.length > 0 ? parts.join(" ") : null;
}



export function respostasDoFieldData(raw: unknown): RespostaDoFormulario[] {
  const list = Array.isArray(raw) ? raw : [];
  const responses: RespostaDoFormulario[] = [];
  for (const item of list) {
    const field = fieldOfForm(item);
    if (!field) continue;
    const key = keyCanonical(field.name as string);
    if (key === "") continue;
    const values = valuesOfField(field);
    if (values.length === 0) continue;
    responses.push({ campo: key, valor: values.join(", ") });
  }
  return responses;
}


export function leadComRespostas(
  base: LeadDoFormulario,
  responses: RespostaDoFormulario[],
): LeadDoFormulario {
  const ofName = firstField(responses, FIELDS_OF_NAME);
  const ofPhone = firstField(responses, FIELDS_OF_PHONE);
  const ofEmail = firstField(responses, FIELDS_OF_EMAIL);



  const consumed = new Set(
    [ofName?.campo, ofPhone?.campo, ofEmail?.campo].filter((c): c is string => Boolean(c)),
  );
  const fields: Record<string, string> = {};
  for (const response of responses) {
    if (consumed.has(response.campo)) continue;
    fields[response.campo] = response.valor;
  }

  const name = (ofName?.valor ?? twoPartName(responses))?.slice(0, 200) ?? null;
  const email = ofEmail?.valor.slice(0, 320) ?? null;

  return {
    ...base,
    respostas: responses,
    campos: fields,
    nome: name !== null && name.trim() !== "" ? name : null,


    telefone: normalizePhoneBR(ofPhone?.valor),
    email: email !== null && email.trim() !== "" ? email : null,
  };
}


function leadOfValue(
  value: ValueOfLeadgen,
  entryTime: number | null,
  pageIdOfEntry: string | null,
): LeadDoFormulario | LeadDescartado {
  const leadgenId = text(value.leadgen_id);
  if (leadgenId === null) return { leadgenId: null, motivo: "sem_leadgen_id" };

  const base: LeadDoFormulario = {
    leadgenId,
    pageId: text(value.page_id) ?? pageIdOfEntry,
    formId: text(value.form_id),
    adId: text(value.ad_id),
    campaignId: text(value.campaign_id),
    criadoEm: seconds(value.created_time),
    entradaEm: entryTime,
    nome: null,
    telefone: null,
    email: null,
    respostas: [],
    campos: {},
  };
  return leadComRespostas(base, respostasDoFieldData(value.field_data));
}


export function lerLeadsDoFormularioMeta(body: string): LeituraDoLeadAds {
  let raw: unknown;
  try {
    raw = JSON.parse(body) as unknown;
  } catch {
    return { ok: false, motivo: "json_invalido" };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, motivo: "json_invalido" };
  }

  const entries = (raw as { entry?: unknown }).entry;
  if (!Array.isArray(entries)) return { ok: true, leads: [], descartados: [] };

  const leads: LeadDoFormulario[] = [];
  const discarded: LeadDescartado[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const page = entry as { id?: unknown; time?: unknown; changes?: unknown };
    const pageId = text(page.id);
    const entryIn = seconds(page.time);
    const changes = page.changes;
    if (!Array.isArray(changes)) continue;

    for (const change of changes) {
      if (!change || typeof change !== "object" || Array.isArray(change)) continue;
      const { field, value } = change as { field?: unknown; value?: unknown };


      if (text(field) !== "leadgen") continue;
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;

      const read = leadOfValue(value as ValueOfLeadgen, entryIn, pageId);
      if ("motivo" in read) discarded.push(read);
      else leads.push(read);
    }
  }

  return { ok: true, leads, descartados: discarded };
}


import { randomBytes } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { isModuleEnabled } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";
import { isOmbudsmanEnabled } from "@/lib/schemas/settings";


export const OMBUDSMAN_CHANNELS = [
  "whatsapp",
  "web",
  "email",
  "telefone",
  "presencial",
  "outro",
] as const;

export type OmbudsmanChannel = (typeof OMBUDSMAN_CHANNELS)[number];


export const OMBUDSMAN_STATUSES = ["recebida", "em_analise", "concluida"] as const;

export type OmbudsmanStatus = (typeof OMBUDSMAN_STATUSES)[number];


export const MIN_TEXT_LENGTH = 1;
export const MAX_TEXT_LENGTH = 20000;


export const reportSchema = z.strictObject({
  texto: z.string().trim().min(MIN_TEXT_LENGTH).max(MAX_TEXT_LENGTH),
  canal: z.enum(OMBUDSMAN_CHANNELS),

  contactId: z.uuid().nullable().optional(),
});

export type NewReport = z.infer<typeof reportSchema>;

export interface RegisteredReport {
  id: string;
  protocolo: string;
  status: OmbudsmanStatus;
  createdAt: string;
}

export type RegistrationResult =
  | { ok: true; manifestacao: RegisteredReport }
  | {
      ok: false;
      erro: "validacao" | "modulo_desligado" | "contato_invalido" | "erro_ao_gravar";
    };

export interface OmbudsmanDeps {
  supabase: SupabaseClient;
  /** A organização do canal que recebeu o relato — NUNCA de argumento do pedido. */
  organizationId: string;
}


export function generateTrackingCode(
  now: Date = new Date(),
  bytes: () => Buffer = () => randomBytes(4),
): string {
  const day = [
    now.getUTCFullYear().toString().padStart(4, "0"),
    (now.getUTCMonth() + 1).toString().padStart(2, "0"),
    now.getUTCDate().toString().padStart(2, "0"),
  ].join("");
  return `OUV-${day}-${bytes().toString("hex").toUpperCase()}`;
}


const UNIQUENESS_VIOLATED = "23505";

function object(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * A organização aceita manifestações agora? `false` também quando a leitura
 * falhou — falha fechada, como `capacidadesDaOrganizacao`:
 */
async function moduleAcceptsRegistration(
  deps: OmbudsmanDeps,
): Promise<{ aceita: boolean; falhou: boolean }> {
  const { data, error } = await deps.supabase
    .from("organizations")
    .select("settings")
    .eq("id", deps.organizationId)
    .maybeSingle();

  if (error) {
    logger.warn("[ouvidoria] leitura da ativação falhou — tratando o módulo como desligado", {
      organization_id: deps.organizationId,
      error: error.message,
    });
    return { aceita: false, falhou: true };
  }

  return { aceita: isOmbudsmanEnabled(object(data)?.settings), falhou: false };
}

/** O contato, se veio, tem de ser DESTA organização. */
async function contactOfOrganization(
  deps: OmbudsmanDeps,
  contactId: string,
): Promise<{ existe: boolean; falhou: boolean }> {
  const { data, error } = await deps.supabase
    .from("contacts")
    .select("id")
    .eq("organization_id", deps.organizationId)
    .eq("id", contactId)
    .maybeSingle();

  if (error) {
    logger.warn("[ouvidoria] conferência do contato falhou no registro", {
      organization_id: deps.organizationId,
      error: error.message,
    });
    return { existe: false, falhou: true };
  }

  return { existe: data !== null && data !== undefined, falhou: false };
}


export async function registerReport(
  deps: OmbudsmanDeps,
  entry: unknown,
): Promise<RegistrationResult> {


  const read = reportSchema.safeParse(entry);
  if (!read.success) return { ok: false, erro: "validacao" };



  if (!(await isModuleEnabled(deps.supabase, "ouvidoria"))) return { ok: false, erro: "modulo_desligado" };

  const activation = await moduleAcceptsRegistration(deps);
  if (activation.falhou) return { ok: false, erro: "erro_ao_gravar" };
  if (!activation.aceita) return { ok: false, erro: "modulo_desligado" };

  const contactId = read.data.contactId ?? null;
  if (contactId) {
    const contact = await contactOfOrganization(deps, contactId);
    if (contact.falhou) return { ok: false, erro: "erro_ao_gravar" };
    if (!contact.existe) return { ok: false, erro: "contato_invalido" };
  }


  // é por organização e a chance de repetir 4 bytes é 1 em 4 bilhões, mas um …
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const protocol = generateTrackingCode();
    const { data, error } = await deps.supabase
      .from("ouvidoria_manifestacoes")
      .insert({
        organization_id: deps.organizationId,
        protocolo: protocol,
        canal: read.data.canal,
        texto: read.data.texto,
        contact_id: contactId,
        status: "recebida",
      })
      .select("id, protocolo, status, created_at")
      .single();

    if (!error) {
      const row = object(data);
      if (!row) return { ok: false, erro: "erro_ao_gravar" };
      return {
        ok: true,
        manifestacao: {
          id: String(row.id),
          protocolo: String(row.protocolo),
          status: row.status as OmbudsmanStatus,
          createdAt: String(row.created_at),
        },
      };
    }

    if (error.code === UNIQUENESS_VIOLATED && attempt === 0) continue;

    logger.error("[ouvidoria] a gravação da manifestação falhou", {
      organization_id: deps.organizationId,
      code: error.code,
      error: error.message.slice(0, 120),
    });
    return { ok: false, erro: "erro_ao_gravar" };
  }

  return { ok: false, erro: "erro_ao_gravar" };
}

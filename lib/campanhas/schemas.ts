
import { z } from "zod";

import { filtroDeAudienciaSchema } from "./audiencia";
import { LIMITE_DO_ASSUNTO_DO_EMAIL, LIMITE_DO_CORPO_DO_EMAIL } from "./conteudo-de-email";
import { variaveisDaCampanhaSchema } from "./modelo";
import { MODOS_DA_MENSAGEM, VELOCIDADES_DA_CAMPANHA } from "./tipos";


export const LIMITE_DO_TEXTO_DO_WHATSAPP = 4096;


export const CANAIS_DA_CAMPANHA = ["whatsapp", "email"] as const;
export type CanalDaCampanha = (typeof CANAIS_DA_CAMPANHA)[number];


export const ritmoSchema = z.object({
  intervalo_segundos: z.number().int().min(1).max(86_400).nullable().optional(),
  janela_inicio_hora: z.number().int().min(0).max(23).nullable().optional(),
  janela_fim_hora: z.number().int().min(1).max(24).nullable().optional(),
  teto_diario: z.number().int().min(1).max(10_000).nullable().optional(),
  teto_horario: z.number().int().min(1).max(10_000).nullable().optional(),

  velocidade: z.enum(VELOCIDADES_DA_CAMPANHA).optional(),

  split_messages: z.boolean().optional(),
});

const baseOfCampaign = {
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).nullable().optional(),

  canal: z.enum(CANAIS_DA_CAMPANHA).optional(),

  channel_session_id: z.string().uuid().optional(),

  message_body: z.string().trim().max(LIMITE_DO_CORPO_DO_EMAIL).nullable().optional(),

  email_subject: z.string().trim().max(LIMITE_DO_ASSUNTO_DO_EMAIL).nullable().optional(),

  message_mode: z.enum(MODOS_DA_MENSAGEM).optional(),
  provider_template_name: z.string().trim().min(1).max(512).nullable().optional(),
  provider_template_language: z.string().trim().min(2).max(15).nullable().optional(),
  provider_template_variables: variaveisDaCampanhaSchema.optional(),
  base_legal: z.enum(["consent", "legitimate_interest"]),
  lia_ref: z.string().trim().max(120).nullable().optional(),
  audience_filter: filtroDeAudienciaSchema.optional(),

  channel_session_ids: z.array(z.string().uuid()).max(10).optional(),

  pipeline_id: z.string().uuid().nullable().optional(),
  stage_id: z.string().uuid().nullable().optional(),
  agent_id: z.string().uuid().nullable().optional(),
};


function isEmailCampaign(c: { canal?: CanalDaCampanha; message_mode?: string }): boolean {
  return c.canal === "email" || c.message_mode === "email";
}


function bodyOfWhatsappFits(c: {
  canal?: CanalDaCampanha;
  message_mode?: string;
  message_body?: string | null;
}): boolean {
  if (isEmailCampaign(c)) return true;
  return (c.message_body ?? "").length <= LIMITE_DO_TEXTO_DO_WHATSAPP;
}

export const criarCampanhaSchema = z
  .object({ ...baseOfCampaign })
  .merge(ritmoSchema)
  .refine((c) => isEmailCampaign(c) || c.channel_session_id !== undefined, {
    message: "Choose the number that sends the WhatsApp campaign.",
    path: ["channel_session_id"],
  })
  .refine((c) => !isEmailCampaign(c) || c.channel_session_id === undefined, {
    message: "An email campaign doesn't use a number: the sending account is the organization's Resend.",
    path: ["channel_session_id"],
  })
  .refine((c) => !isEmailCampaign(c) || (c.channel_session_ids ?? []).length === 0, {
    message: "An email campaign doesn't use number rotation.",
    path: ["channel_session_ids"],
  })
  .refine(bodyOfWhatsappFits, {
    message: `The WhatsApp text is over ${LIMITE_DO_TEXTO_DO_WHATSAPP} characters.`,
    path: ["message_body"],
  })
  .refine(
    (c) => c.base_legal !== "legitimate_interest" || (c.lia_ref ?? "").trim() !== "",
    {
      message:
        "Legitimate interest requires the assessment reference (LIA) — it's what answers anyone who asks on what basis they received the message.",
      path: ["lia_ref"],
    },
  )
  .refine((c) => c.stage_id == null || c.pipeline_id != null, {
    message: "Choose the pipeline before the stage — a stage without a pipeline would be a card without a column.",
    path: ["stage_id"],
  })
  .refine(
    (c) =>
      c.janela_inicio_hora == null ||
      c.janela_fim_hora == null ||
      c.janela_fim_hora > c.janela_inicio_hora,
    { message: "The window must end after it starts.", path: ["janela_fim_hora"] },
  );


export const editarCampanhaSchema = z
  .object({
    name: baseOfCampaign.name.optional(),
    description: baseOfCampaign.description,
    channel_session_id: baseOfCampaign.channel_session_id,
    message_body: baseOfCampaign.message_body,
    email_subject: baseOfCampaign.email_subject,
    message_mode: baseOfCampaign.message_mode,
    provider_template_name: baseOfCampaign.provider_template_name,
    provider_template_language: baseOfCampaign.provider_template_language,
    provider_template_variables: baseOfCampaign.provider_template_variables,
    base_legal: baseOfCampaign.base_legal.optional(),
    lia_ref: baseOfCampaign.lia_ref,
    audience_filter: filtroDeAudienciaSchema.optional(),
    channel_session_ids: baseOfCampaign.channel_session_ids,
    pipeline_id: baseOfCampaign.pipeline_id,
    stage_id: baseOfCampaign.stage_id,
    agent_id: baseOfCampaign.agent_id,
  })
  .merge(ritmoSchema);

export const previaSchema = z.object({
  audience_filter: filtroDeAudienciaSchema,

  message_body: z.string().max(LIMITE_DO_CORPO_DO_EMAIL).default(""),

  canal: z.enum(CANAIS_DA_CAMPANHA).optional(),
  campaign_id: z.string().uuid().optional(),

  modelo: z
    .object({
      channel_session_id: z.string().uuid(),
      name: z.string().trim().min(1).max(512),
      language: z.string().trim().min(2).max(15),
      variables: variaveisDaCampanhaSchema.default({}),
    })
    .optional(),
});

export const criarTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(4096),
});

export const editarTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  body: z.string().trim().min(1).max(4096).optional(),
});


export const criarExclusaoSchema = z.object({
  address: z.string().trim().min(8).max(32),
  reason: z.string().trim().max(240).nullable().optional(),
  contact_id: z.string().uuid().nullable().optional(),
});

export const agendarSchema = z.object({ scheduled_at: z.string().datetime() });
export const testarSchema = z.object({ contact_id: z.string().uuid() });

export const listarCampanhasSchema = z.object({
  status: z.string().trim().max(20).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const listarDestinatariosSchema = z.object({
  status: z.string().trim().max(20).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});


export function codificarCursor(c: { created_at: string; id: string }): string {
  return Buffer.from(`${c.created_at}|${c.id}`, "utf8").toString("base64url");
}

export function decodificarCursor(raw: string): { created_at: string; id: string } | null {
  try {
    const [created_at, id] = Buffer.from(raw, "base64url").toString("utf8").split("|");
    if (!created_at || !id) return null;
    return { created_at, id };
  } catch {
    return null;
  }
}

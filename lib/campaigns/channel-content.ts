
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ApiErrorCode } from "@/lib/api/errors";
import {
  EMAIL_CAMPAIGN_CHANNEL,
  channelSupportsBroadcast,
  channelCampaignMode,
} from "@/lib/channels/capabilities";
import { resendAccountStatus } from "@/lib/email/organization-resend";
import { isModuleEnabled } from "@/lib/installation/modules";

import { verifyEmailContent } from "./email-content";
import type { CampaignVariables } from "./template";
import { verifyCampaignTemplate } from "./connection-template";
import type { MessageMode, CampaignSpeed } from "./types";

export interface ContentRequest {
  message_mode?: MessageMode | undefined;
  message_body?: string | null | undefined;

  email_subject?: string | null | undefined;
  provider_template_name?: string | null | undefined;
  provider_template_language?: string | null | undefined;
  provider_template_variables?: CampaignVariables | undefined;
}

export type ContentColumns = {
  message_mode: MessageMode;
  provider_template_name: string | null;
  provider_template_language: string | null;
  provider_template_variables: CampaignVariables;

  email_subject: string | null;
};

export type ContentDecision =
  | {
      ok: true;
      colunas: ContentColumns;
      modo: MessageMode;

      conteudoDeEmail?: { assunto: string; corpo: string };
    }
  | { ok: false; codigo: ApiErrorCode; mensagem: string; status: number };


export async function readChannelMode(
  db: SupabaseClient,
  organizationId: string,
  channelSessionId: string | null,
): Promise<{ existe: false } | { existe: true; modo: MessageMode | null; transmissao: boolean }> {
  if (channelSessionId === null) {
    return {
      existe: true,
      modo: channelCampaignMode(EMAIL_CAMPAIGN_CHANNEL),
      transmissao: false,
    };
  }
  const { data } = await db
    .from("channel_sessions")
    .select("id, provider")
    .eq("organization_id", organizationId)
    .eq("id", channelSessionId)
    .maybeSingle();
  if (!data) return { existe: false };
  const provider = (data as { provider?: string | null }).provider;
  return { existe: true, modo: channelCampaignMode(provider), transmissao: channelSupportsBroadcast(provider) };
}


export async function decideContent(
  db: SupabaseClient,
  entry: {
    organizationId: string;

    channelSessionId: string | null;
    extras: readonly string[];
    modoDoCanal: MessageMode | null;
    pedido: ContentRequest;
  },
): Promise<ContentDecision> {
  const mode = entry.modoDoCanal;
  if (mode === null) {
    return {
      ok: false,
      codigo: "campaign_channel_unavailable",
      mensagem: "This channel doesn't send campaigns.",
      status: 409,
    };
  }


  if (mode === "email" && !(await isModuleEnabled(db, "campanha_por_email"))) {
    return {
      ok: false,
      codigo: "campaign_email_disabled",
      mensagem: "Email campaigns are turned off in this installation.",
      status: 404,
    };
  }
  if (entry.pedido.message_mode !== undefined && entry.pedido.message_mode !== mode) {
    return {
      ok: false,
      codigo: "campaign_incompatible_channel_mode",
      mensagem:
        mode === "email"
          ? "An email campaign sends a subject and body; the WhatsApp mode (text or template) belongs to the number."
          : mode === "template"
            ? "An official number only sends campaigns with an approved template: outside the 24 hours free text is rejected."
            : "A QR number sends free text; approved templates are for the official number.",
      status: 422,
    };
  }



  if (mode === "email") {


    const subjectRequest = (entry.pedido.email_subject ?? "").trim();
    if (entry.extras.length > 0) {
      return {
        ok: false,
        codigo: "campaign_incompatible_channel_mode",
        mensagem: "An email campaign doesn't use a number: there's no connection rotation.",
        status: 422,
      };
    }
    if (
      (entry.pedido.provider_template_name ?? "").trim() !== "" ||
      (entry.pedido.provider_template_language ?? "").trim() !== ""
    ) {
      return {
        ok: false,
        codigo: "campaign_incompatible_channel_mode",
        mensagem: "An email campaign doesn't use an approved template: the subject and body are free text.",
        status: 422,
      };
    }


    let account: Awaited<ReturnType<typeof resendAccountStatus>>;
    try {
      account = await resendAccountStatus(db, entry.organizationId);
    } catch {
      return {
        ok: false,
        codigo: "campaign_email_account_unavailable",
        mensagem:
          "This organization's email sending account couldn't be read right now. Try again in a moment.",
        status: 503,
      };
    }
    if (account === null) {
      return {
        ok: false,
        codigo: "campaign_email_account_missing",
        mensagem:
          "This organization hasn't connected the Resend account yet: without it there's no sender, and the email campaign can't be saved.",
        status: 409,
      };
    }

    const conference = verifyEmailContent({
      email_subject: subjectRequest,
      message_body: entry.pedido.message_body,
    });
    if (!conference.ok) {
      return { ok: false, codigo: conference.codigo, mensagem: conference.mensagem, status: conference.status };
    }

    return {
      ok: true,
      modo: mode,
      colunas: {
        message_mode: "email",
        provider_template_name: null,
        provider_template_language: null,
        provider_template_variables: {},
        email_subject: conference.conteudo.assunto,
      },
      conteudoDeEmail: conference.conteudo,
    };
  }


  if ((entry.pedido.email_subject ?? "").trim() !== "") {
    return {
      ok: false,
      codigo: "campaign_incompatible_channel_mode",
      mensagem:
        "The subject is for email: on WhatsApp the campaign sends free text (QR number) or an approved template (official number).",
      status: 422,
    };
  }

  if (mode === "text") {
    return {
      ok: true,
      modo: mode,
      colunas: {
        message_mode: "text",
        provider_template_name: null,
        provider_template_language: null,
        provider_template_variables: {},
        email_subject: null,
      },
    };
  }

  const channelOfNumber = entry.channelSessionId;
  if (channelOfNumber === null) {
    return {
      ok: false,
      codigo: "campaign_channel_unavailable",
      mensagem: "A campaign with an approved template requires the official number that has the template.",
      status: 409,
    };
  }

  if (entry.extras.length > 0) {
    return {
      ok: false,
      codigo: "campaign_template_requires_one_number",
      mensagem:
        "A campaign with an approved template goes out from a single number: each number has its own templates on the platform.",
      status: 422,
    };
  }

  const name = entry.pedido.provider_template_name?.trim() || null;
  const language = entry.pedido.provider_template_language?.trim() || null;
  const variables = entry.pedido.provider_template_variables ?? {};
  if (name !== null || language !== null) {
    if (name === null || language === null) {
      return {
        ok: false,
        codigo: "campaign_template_not_found",
        mensagem: "Choose the template and its language.",
        status: 422,
      };
    }
    const conference = await verifyCampaignTemplate(
      db,
      { organizationId: entry.organizationId, channelSessionId: channelOfNumber, name, language },
      variables,
    );
    if (!conference.ok) {
      return { ok: false, codigo: conference.codigo, mensagem: conference.mensagem, status: 422 };
    }
  }

  return {
    ok: true,
    modo: mode,
    colunas: {
      message_mode: "template",
      provider_template_name: name,
      provider_template_language: language,
      provider_template_variables: variables,
      email_subject: null,
    },
  };
}

export type SpeedDecision =
  | { ok: true; velocidade: CampaignSpeed }
  | {
      ok: false;
      codigo: ApiErrorCode;

      mensagem: string;
      status: number;
      valores?: Record<string, string>;
    };


export function writeFields(
  decision: Extract<ContentDecision, { ok: true }>,
  messageBodyRequest: string | null | undefined,
): ContentColumns & { message_body: string | null } {
  return {
    message_body:
      decision.modo === "template"
        ? null
        : (decision.conteudoDeEmail?.corpo ?? messageBodyRequest ?? null),
    ...decision.colunas,
  };
}


export function rejectionPhrase(
  refusal: { mensagem: string; valores?: Record<string, string> },
  translate: (text: string) => string,
): string {
  return Object.entries(refusal.valores ?? {}).reduce(
    (sentence, [key, value]) => sentence.replaceAll(`{${key}}`, value),
    translate(refusal.mensagem),
  );
}


export function variablesPerPerson(variables: CampaignVariables): string[] {
  return Object.entries(variables)
    .filter(([, source]) => source.kind !== "fixed")
    .map(([key]) => key)
    .sort();
}


export function decideSpeed(entry: {
  pedida: CampaignSpeed | undefined;
  atual: CampaignSpeed;
  modo: MessageMode;

  transmissao: boolean;

  variaveis: CampaignVariables;
}): SpeedDecision {
  if ((entry.pedida === "rapida" || entry.pedida === "transmissao") && entry.modo !== "template") {
    return {
      ok: false,
      codigo: "campaign_unsupported_channel_speed",
      mensagem:
        entry.pedida === "rapida"
          ? "Fast sending is only for the official number, with an approved template: on a QR number the burst leads to a ban."
          : "Broadcast is only for the official number, with an approved template.",
      status: 422,
    };
  }
  const speed = entry.modo === "template" ? (entry.pedida ?? entry.atual) : "gradual";
  if (speed !== "transmissao") return { ok: true, velocidade: speed };

  if (!entry.transmissao) {
    if (entry.pedida === "transmissao") {
      return {
        ok: false,
        codigo: "campaign_unsupported_channel_speed",
        mensagem: "This number doesn't do broadcast: its provider doesn't receive the whole list. Use fast sending.",
        status: 422,
      };
    }
    return { ok: true, velocidade: "rapida" };
  }

  const byPerson = variablesPerPerson(entry.variaveis);
  if (byPerson.length > 0) {
    return {
      ok: false,
      codigo: "campaign_broadcast_has_recipient_variable",
      mensagem:
        "Broadcast sends the same text to everyone, and this template uses each person's data ({variaveis}). Write fixed text in those variables or use fast sending.",
      status: 422,
      valores: { variaveis: byPerson.map((k) => `{{${k}}}`).join(", ") },
    };
  }
  return { ok: true, velocidade: speed };
}

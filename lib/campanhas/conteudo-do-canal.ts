
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ApiErrorCode } from "@/lib/api/errors";
import {
  CANAL_DE_CAMPANHA_EMAIL,
  canalTemTransmissao,
  modoDeCampanhaDoCanal,
} from "@/lib/channels/capabilities";
import { estadoDaContaResend } from "@/lib/email/resend-da-organizacao";
import { moduloLigado } from "@/lib/instalacao/modulos";

import { conferirConteudoDeEmail } from "./conteudo-de-email";
import type { VariaveisDaCampanha } from "./modelo";
import { conferirModeloDaCampanha } from "./modelo-da-conexao";
import type { ModoDaMensagem, VelocidadeDaCampanha } from "./tipos";

export interface PedidoDeConteudo {
  message_mode?: ModoDaMensagem | undefined;
  message_body?: string | null | undefined;

  email_subject?: string | null | undefined;
  provider_template_name?: string | null | undefined;
  provider_template_language?: string | null | undefined;
  provider_template_variables?: VariaveisDaCampanha | undefined;
}

export type ColunasDoConteudo = {
  message_mode: ModoDaMensagem;
  provider_template_name: string | null;
  provider_template_language: string | null;
  provider_template_variables: VariaveisDaCampanha;

  email_subject: string | null;
};

export type DecisaoDoConteudo =
  | {
      ok: true;
      colunas: ColunasDoConteudo;
      modo: ModoDaMensagem;

      conteudoDeEmail?: { assunto: string; corpo: string };
    }
  | { ok: false; codigo: ApiErrorCode; mensagem: string; status: number };


export async function lerModoDoCanal(
  db: SupabaseClient,
  organizationId: string,
  channelSessionId: string | null,
): Promise<{ existe: false } | { existe: true; modo: ModoDaMensagem | null; transmissao: boolean }> {
  if (channelSessionId === null) {
    return {
      existe: true,
      modo: modoDeCampanhaDoCanal(CANAL_DE_CAMPANHA_EMAIL),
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
  return { existe: true, modo: modoDeCampanhaDoCanal(provider), transmissao: canalTemTransmissao(provider) };
}


export async function decidirConteudo(
  db: SupabaseClient,
  entry: {
    organizationId: string;

    channelSessionId: string | null;
    extras: readonly string[];
    modoDoCanal: ModoDaMensagem | null;
    pedido: PedidoDeConteudo;
  },
): Promise<DecisaoDoConteudo> {
  const mode = entry.modoDoCanal;
  if (mode === null) {
    return {
      ok: false,
      codigo: "campanha_canal_indisponivel",
      mensagem: "This channel doesn't send campaigns.",
      status: 409,
    };
  }


  if (mode === "email" && !(await moduloLigado(db, "campanha_por_email"))) {
    return {
      ok: false,
      codigo: "campanha_email_desligada",
      mensagem: "Email campaigns are turned off in this installation.",
      status: 404,
    };
  }
  if (entry.pedido.message_mode !== undefined && entry.pedido.message_mode !== mode) {
    return {
      ok: false,
      codigo: "campanha_modo_do_canal",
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
        codigo: "campanha_modo_do_canal",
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
        codigo: "campanha_modo_do_canal",
        mensagem: "An email campaign doesn't use an approved template: the subject and body are free text.",
        status: 422,
      };
    }


    let account: Awaited<ReturnType<typeof estadoDaContaResend>>;
    try {
      account = await estadoDaContaResend(db, entry.organizationId);
    } catch {
      return {
        ok: false,
        codigo: "campanha_email_conta_indisponivel",
        mensagem:
          "This organization's email sending account couldn't be read right now. Try again in a moment.",
        status: 503,
      };
    }
    if (account === null) {
      return {
        ok: false,
        codigo: "campanha_email_sem_conta",
        mensagem:
          "This organization hasn't connected the Resend account yet: without it there's no sender, and the email campaign can't be saved.",
        status: 409,
      };
    }

    const conference = conferirConteudoDeEmail({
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
      codigo: "campanha_modo_do_canal",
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
      codigo: "campanha_canal_indisponivel",
      mensagem: "A campaign with an approved template requires the official number that has the template.",
      status: 409,
    };
  }

  if (entry.extras.length > 0) {
    return {
      ok: false,
      codigo: "campanha_modelo_um_numero",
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
        codigo: "campanha_modelo_inexistente",
        mensagem: "Choose the template and its language.",
        status: 422,
      };
    }
    const conference = await conferirModeloDaCampanha(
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

export type DecisaoDaVelocidade =
  | { ok: true; velocidade: VelocidadeDaCampanha }
  | {
      ok: false;
      codigo: ApiErrorCode;

      mensagem: string;
      status: number;
      valores?: Record<string, string>;
    };


export function camposDeGravacao(
  decision: Extract<DecisaoDoConteudo, { ok: true }>,
  messageBodyRequest: string | null | undefined,
): ColunasDoConteudo & { message_body: string | null } {
  return {
    message_body:
      decision.modo === "template"
        ? null
        : (decision.conteudoDeEmail?.corpo ?? messageBodyRequest ?? null),
    ...decision.colunas,
  };
}


export function fraseDaRecusa(
  refusal: { mensagem: string; valores?: Record<string, string> },
  translate: (text: string) => string,
): string {
  return Object.entries(refusal.valores ?? {}).reduce(
    (sentence, [key, value]) => sentence.replaceAll(`{${key}}`, value),
    translate(refusal.mensagem),
  );
}


export function variaveisPorPessoa(variables: VariaveisDaCampanha): string[] {
  return Object.entries(variables)
    .filter(([, source]) => source.kind !== "fixed")
    .map(([key]) => key)
    .sort();
}


export function decidirVelocidade(entry: {
  pedida: VelocidadeDaCampanha | undefined;
  atual: VelocidadeDaCampanha;
  modo: ModoDaMensagem;

  transmissao: boolean;

  variaveis: VariaveisDaCampanha;
}): DecisaoDaVelocidade {
  if ((entry.pedida === "rapida" || entry.pedida === "transmissao") && entry.modo !== "template") {
    return {
      ok: false,
      codigo: "campanha_velocidade_do_canal",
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
        codigo: "campanha_velocidade_do_canal",
        mensagem: "This number doesn't do broadcast: its provider doesn't receive the whole list. Use fast sending.",
        status: 422,
      };
    }
    return { ok: true, velocidade: "rapida" };
  }

  const byPerson = variaveisPorPessoa(entry.variaveis);
  if (byPerson.length > 0) {
    return {
      ok: false,
      codigo: "campanha_transmissao_variavel",
      mensagem:
        "Broadcast sends the same text to everyone, and this template uses each person's data ({variaveis}). Write fixed text in those variables or use fast sending.",
      status: 422,
      valores: { variaveis: byPerson.map((k) => `{{${k}}}`).join(", ") },
    };
  }
  return { ok: true, velocidade: speed };
}

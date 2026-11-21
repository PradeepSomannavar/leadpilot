/** O CONTEÚDO DA CAMPANHA SEGUE O QUE O CANAL ACEITA (migrations 0710 e 9334). */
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
  /** Só do canal de e-mail (#3441): assunto. Nos demais canais é recusado. */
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
  /** Assunto do e-mail; `null` em todo modo que não é `email`. */
  email_subject: string | null;
};

export type DecisaoDoConteudo =
  | {
      ok: true;
      colunas: ColunasDoConteudo;
      modo: ModoDaMensagem;
      /**
       * O texto do e-mail já conferido e aparado. Vai junto porque `message_body`
       * não é coluna de `ColunasDoConteudo` (o texto do WhatsApp é escrito pela …
       */
      conteudoDeEmail?: { assunto: string; corpo: string };
    }
  | { ok: false; codigo: ApiErrorCode; mensagem: string; status: number };

/**
 * O modo que o canal aceita, lido do banco. `null` = conexão inexistente nesta
 * organização. `channelSessionId` nulo é o canal de E-MAIL:
 */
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

/** Decide as colunas de conteúdo de uma campanha para o número dado. */
export async function decidirConteudo(
  db: SupabaseClient,
  entrada: {
    organizationId: string;
    /** `null` = canal de e-mail (#3441): não há número, e não há linha a conferir. */
    channelSessionId: string | null;
    extras: readonly string[];
    modoDoCanal: ModoDaMensagem | null;
    pedido: PedidoDeConteudo;
  },
): Promise<DecisaoDoConteudo> {
  const modo = entrada.modoDoCanal;
  if (modo === null) {
    return {
      ok: false,
      codigo: "campanha_canal_indisponivel",
      mensagem: "This channel doesn't send campaigns.",
      status: 409,
    };
  }
  // Doc 305 (A): a campanha por e-mail é o módulo `campanha_por_email`, desligado
  // de fábrica enquanto não existir o envio com descadastro.
  if (modo === "email" && !(await moduloLigado(db, "campanha_por_email"))) {
    return {
      ok: false,
      codigo: "campanha_email_desligada",
      mensagem: "Email campaigns are turned off in this installation.",
      status: 404,
    };
  }
  if (entrada.pedido.message_mode !== undefined && entrada.pedido.message_mode !== modo) {
    return {
      ok: false,
      codigo: "campanha_modo_do_canal",
      mensagem:
        modo === "email"
          ? "An email campaign sends a subject and body; the WhatsApp mode (text or template) belongs to the number."
          : modo === "template"
            ? "An official number only sends campaigns with an approved template: outside the 24 hours free text is rejected."
            : "A QR number sends free text; approved templates are for the official number.",
      status: 422,
    };
  }

  // Vem antes dos ramos do WhatsApp porque o modo é OUTRO canal: nenhuma das
  // regras abaixo (modelo, rodízio de números, velocidade) se aplica.
  if (modo === "email") {
    // Assunto é do e-mail e de mais ninguém: aceitá-lo num número faria a tela
    // prometer um campo que o envio ignoraria.
    const assuntoPedido = (entrada.pedido.email_subject ?? "").trim();
    if (entrada.extras.length > 0) {
      return {
        ok: false,
        codigo: "campanha_modo_do_canal",
        mensagem: "An email campaign doesn't use a number: there's no connection rotation.",
        status: 422,
      };
    }
    if (
      (entrada.pedido.provider_template_name ?? "").trim() !== "" ||
      (entrada.pedido.provider_template_language ?? "").trim() !== ""
    ) {
      return {
        ok: false,
        codigo: "campanha_modo_do_canal",
        mensagem: "An email campaign doesn't use an approved template: the subject and body are free text.",
        status: 422,
      };
    }

    // A régua da conta: ausência de linha recusa com motivo próprio;
    let conta: Awaited<ReturnType<typeof estadoDaContaResend>>;
    try {
      conta = await estadoDaContaResend(db, entrada.organizationId);
    } catch {
      return {
        ok: false,
        codigo: "campanha_email_conta_indisponivel",
        mensagem:
          "This organization's email sending account couldn't be read right now. Try again in a moment.",
        status: 503,
      };
    }
    if (conta === null) {
      return {
        ok: false,
        codigo: "campanha_email_sem_conta",
        mensagem:
          "This organization hasn't connected the Resend account yet: without it there's no sender, and the email campaign can't be saved.",
        status: 409,
      };
    }

    const conferencia = conferirConteudoDeEmail({
      email_subject: assuntoPedido,
      message_body: entrada.pedido.message_body,
    });
    if (!conferencia.ok) {
      return { ok: false, codigo: conferencia.codigo, mensagem: conferencia.mensagem, status: conferencia.status };
    }

    return {
      ok: true,
      modo,
      colunas: {
        message_mode: "email",
        provider_template_name: null,
        provider_template_language: null,
        provider_template_variables: {},
        email_subject: conferencia.conteudo.assunto,
      },
      conteudoDeEmail: conferencia.conteudo,
    };
  }

  // Do WhatsApp em diante, assunto não existe.
  if ((entrada.pedido.email_subject ?? "").trim() !== "") {
    return {
      ok: false,
      codigo: "campanha_modo_do_canal",
      mensagem:
        "The subject is for email: on WhatsApp the campaign sends free text (QR number) or an approved template (official number).",
      status: 422,
    };
  }

  if (modo === "text") {
    return {
      ok: true,
      modo,
      colunas: {
        message_mode: "text",
        provider_template_name: null,
        provider_template_language: null,
        provider_template_variables: {},
        email_subject: null,
      },
    };
  }

  const canalDoNumero = entrada.channelSessionId;
  if (canalDoNumero === null) {
    return {
      ok: false,
      codigo: "campanha_canal_indisponivel",
      mensagem: "A campaign with an approved template requires the official number that has the template.",
      status: 409,
    };
  }

  if (entrada.extras.length > 0) {
    return {
      ok: false,
      codigo: "campanha_modelo_um_numero",
      mensagem:
        "A campaign with an approved template goes out from a single number: each number has its own templates on the platform.",
      status: 422,
    };
  }

  const name = entrada.pedido.provider_template_name?.trim() || null;
  const language = entrada.pedido.provider_template_language?.trim() || null;
  const variaveis = entrada.pedido.provider_template_variables ?? {};
  if (name !== null || language !== null) {
    if (name === null || language === null) {
      return {
        ok: false,
        codigo: "campanha_modelo_inexistente",
        mensagem: "Choose the template and its language.",
        status: 422,
      };
    }
    const conferencia = await conferirModeloDaCampanha(
      db,
      { organizationId: entrada.organizationId, channelSessionId: canalDoNumero, name, language },
      variaveis,
    );
    if (!conferencia.ok) {
      return { ok: false, codigo: conferencia.codigo, mensagem: conferencia.mensagem, status: 422 };
    }
  }

  return {
    ok: true,
    modo,
    colunas: {
      message_mode: "template",
      provider_template_name: name,
      provider_template_language: language,
      provider_template_variables: variaveis,
      email_subject: null,
    },
  };
}

export type DecisaoDaVelocidade =
  | { ok: true; velocidade: VelocidadeDaCampanha }
  | {
      ok: false;
      codigo: ApiErrorCode;
      /** Com marcadores (`{variaveis}`) para a frase ser traduzida inteira; os valores vêm em `valores`. */
      mensagem: string;
      status: number;
      valores?: Record<string, string>;
    };

/**
 * As colunas que a GRAVAÇÃO recebe, a partir da decisão — a segunda metade da
 * porta única:
 */
export function camposDeGravacao(
  decisao: Extract<DecisaoDoConteudo, { ok: true }>,
  messageBodyPedido: string | null | undefined,
): ColunasDoConteudo & { message_body: string | null } {
  return {
    message_body:
      decisao.modo === "template"
        ? null
        : (decisao.conteudoDeEmail?.corpo ?? messageBodyPedido ?? null),
    ...decisao.colunas,
  };
}

/** A frase da recusa já traduzida, com os marcadores trocados pelos valores. */
export function fraseDaRecusa(
  recusa: { mensagem: string; valores?: Record<string, string> },
  traduzir: (texto: string) => string,
): string {
  return Object.entries(recusa.valores ?? {}).reduce(
    (frase, [chave, valor]) => frase.replaceAll(`{${chave}}`, valor),
    traduzir(recusa.mensagem),
  );
}

/**
 * As variáveis que mudam de pessoa para pessoa (nome, campo do negócio) — as que
 * a transmissão não sabe mandar:
 */
export function variaveisPorPessoa(variaveis: VariaveisDaCampanha): string[] {
  return Object.entries(variaveis)
    .filter(([, fonte]) => fonte.kind !== "fixed")
    .map(([chave]) => chave)
    .sort();
}

/**
 * A VELOCIDADE SEGUE O CONTEÚDO (migrations 0711 e 0712): rápida e transmissão
 * só com modelo aprovado, que é o número oficial.
 */
export function decidirVelocidade(entrada: {
  pedida: VelocidadeDaCampanha | undefined;
  atual: VelocidadeDaCampanha;
  modo: ModoDaMensagem;
  /** O provedor do número faz transmissão (capability). */
  transmissao: boolean;
  /** De onde sai cada variável do modelo: a transmissão só aceita texto fixo. */
  variaveis: VariaveisDaCampanha;
}): DecisaoDaVelocidade {
  if ((entrada.pedida === "rapida" || entrada.pedida === "transmissao") && entrada.modo !== "template") {
    return {
      ok: false,
      codigo: "campanha_velocidade_do_canal",
      mensagem:
        entrada.pedida === "rapida"
          ? "Fast sending is only for the official number, with an approved template: on a QR number the burst leads to a ban."
          : "Broadcast is only for the official number, with an approved template.",
      status: 422,
    };
  }
  const velocidade = entrada.modo === "template" ? (entrada.pedida ?? entrada.atual) : "gradual";
  if (velocidade !== "transmissao") return { ok: true, velocidade };

  if (!entrada.transmissao) {
    if (entrada.pedida === "transmissao") {
      return {
        ok: false,
        codigo: "campanha_velocidade_do_canal",
        mensagem: "This number doesn't do broadcast: its provider doesn't receive the whole list. Use fast sending.",
        status: 422,
      };
    }
    return { ok: true, velocidade: "rapida" };
  }

  const porPessoa = variaveisPorPessoa(entrada.variaveis);
  if (porPessoa.length > 0) {
    return {
      ok: false,
      codigo: "campanha_transmissao_variavel",
      mensagem:
        "Broadcast sends the same text to everyone, and this template uses each person's data ({variaveis}). Write fixed text in those variables or use fast sending.",
      status: 422,
      valores: { variaveis: porPessoa.map((k) => `{{${k}}}`).join(", ") },
    };
  }
  return { ok: true, velocidade };
}

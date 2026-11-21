/** OS AVISOS DO ART. 12.º — o que o sistema diz ao TITULAR depois que decide. */
import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";
import { sendEmail } from "@/lib/email/roteador";
import { citacaoDaLei, type PerfilDoPais } from "@/lib/legal/perfil-do-pais";
import { EmailNotConfigured, EmailSendFailed } from "@/lib/lgpd/email-delivery";

export class MotivoObrigatorio extends Error {
  constructor() {
    super("the refusal or extension notice under Art. 12 requires the written reason");
    this.name = "MotivoObrigatorio";
  }
}

/** Os TRÊS desfechos que a lei manda comunicar ao titular. */
export type DesfechoDoPedido = "apagamento" | "recusa" | "prorrogacao";

export interface AvisoArt12 {
  desfecho: DesfechoDoPedido;
  /** `lgpd_requests.id` — o mesmo curto do e-mail de exportação. */
  requestId: string;
  /** A marca de quem OPEROU o pedido, já resolvida por `marcaDaSaida`. */
  marca: MarcaDeSaida;
  /** O país da organização decide a lei, o rótulo e a língua do texto. */
  perfil: PerfilDoPais;
  /** Obrigatório em `recusa` e `prorrogacao`; ignorado em `apagamento`. */
  motivo?: string | null;
  /** A data nova prometida na prorrogação. */
  novaData?: Date | null;
  /** O prazo de um mês, contado do recebimento — é ele que o texto afirma cumprir. */
  prazoDeUmMes: Date;
  /** Recebimento do pedido, para o texto mostrar de quando se conta. */
  recebidoEm: Date;
  /** O instante do envio, injetável para o texto poder ser medido; padrão: agora. */
  agora?: Date;
  /** Só fora do Brasil; o mesmo contrato do e-mail de exportação. */
  fuso?: string | undefined;
}

export interface TextoDoAviso {
  subject: string;
  html: string;
  text: string;
}

/** O fim do prazo de um mês contado de `recebidoEm`. */
export function prazoDeUmMes(recebidoEm: Date): Date {
  const fim = new Date(recebidoEm.getTime());
  fim.setUTCMonth(fim.getUTCMonth() + 1);
  return fim;
}

/** O aviso de recusa/prorrogação tem de sair até aqui — art. 12.º, n.os 3 e 4. */
export function dentroDoPrazoDeUmMes(recebidoEm: Date, agora: Date = new Date()): boolean {
  const fim = prazoDeUmMes(recebidoEm);
  const fimDoDia = Date.UTC(fim.getUTCFullYear(), fim.getUTCMonth(), fim.getUTCDate() + 1) - 1;
  return agora.getTime() <= fimDoDia;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** O prazo escrito no fuso da organização, com o NOME do fuso — mesma borda do e-mail de exportação. */
function dataComFuso(quando: Date, fuso: string | undefined): string {
  const formato = (timeZone: string) => quando.toLocaleDateString("pt-PT", { timeZone, timeZoneName: "short" });
  try {
    return formato(fuso ?? "UTC");
  } catch {
    return formato("UTC");
  }
}

const MOTIVOS_OBRIGATORIOS: ReadonlySet<DesfechoDoPedido> = new Set(["recusa", "prorrogacao"]);

/** O motivo limpo; `null` quando não veio nada que preste. */
function motivoLido(aviso: AvisoArt12): string | null {
  const bruto = (aviso.motivo ?? "").trim();
  return bruto === "" ? null : bruto;
}

/** O rótulo da linha da lei, do PERFIL — como o e-mail de exportação faz. */
function rotuloDaBaseLegal(perfil: PerfilDoPais): string {
  void perfil;
  return "Right exercised";
}

/** A linha da citação pronta (rótulo do perfil + lei revisada), ou `null` sem lei revisada. */
function linhaDaBaseLegal(perfil: PerfilDoPais): string | null {
  const citacao = citacaoDaLei(perfil);
  return citacao ? `${rotuloDaBaseLegal(perfil)}: ${citacao}.` : null;
}

/**
 * Monta o aviso. Função PURA: não lê `env`, não manda e-mail, não toca banco —
 * é ela que os testes leem linha a linha.
 */
export function montarAvisoArt12(aviso: AvisoArt12): TextoDoAviso {
  const motivo = motivoLido(aviso);
  if (MOTIVOS_OBRIGATORIOS.has(aviso.desfecho) && motivo === null) {
    throw new MotivoObrigatorio();
  }

  const shortId = aviso.requestId.slice(0, 8);
  return mensagem(aviso, shortId, escapeHtml(aviso.marca.nome), motivo);
}

/** O corpo do aviso, para a organização de FORA do Brasil (pt-PT, sem LGPD). */
function mensagem(
  aviso: AvisoArt12,
  shortId: string,
  orgName: string,
  motivo: string | null,
): TextoDoAviso {
  const base = linhaDaBaseLegal(aviso.perfil);
  const prazoFmt = dataComFuso(aviso.prazoDeUmMes, aviso.fuso);
  const recebidoFmt = dataComFuso(aviso.recebidoEm, aviso.fuso);
  // A frase do prazo só afirma cumprimento quando o cumprimento aconteceu.
  const dentro = dentroDoPrazoDeUmMes(aviso.recebidoEm, aviso.agora ?? new Date());

  const linhas: Record<DesfechoDoPedido, { subject: string; bloco: string[] }> = {
    apagamento: {
      subject: `Your personal data request was fulfilled #${shortId}`,
      bloco: [
        `  <p>Your request to erase personal data was fulfilled by <strong>${orgName}</strong>: the contact, the conversation and the support history we had about you were irreversibly deleted.</p>`,
        "  <p>What remains doesn't identify you: what's left is statistical and operational, without name, phone, email or document.</p>",
        dentro
          ? `  <p>Fulfilled within one month of receipt (by ${prazoFmt}), as the law requires for erasure.</p>`
          : `  <p>The one-month period from receipt ended on ${prazoFmt}; this notice follows the fulfillment of the request.</p>`,
      ],
    },
    recusa: {
      subject: `Your personal data request was not fulfilled #${shortId}`,
      bloco: [
        `  <p>Your personal data request, received on ${recebidoFmt}, <strong>was not fulfilled</strong> by <strong>${orgName}</strong>.</p>`,
        `  <p><strong>Reason:</strong> ${escapeHtml(motivo ?? "")}</p>`,
        `  <p>This notice follows the one-month period from receipt (by ${prazoFmt}), as the law requires for a refusal.</p>`,
      ],
    },
    prorrogacao: {
      subject: `Your personal data request was extended #${shortId}`,
      bloco: [
        `  <p>Your personal data request, received on ${recebidoFmt}, is still being processed by <strong>${orgName}</strong> and was extended.</p>`,
        `  <p><strong>Reason for the extension:</strong> ${escapeHtml(motivo ?? "")}</p>`,
        `  <p>The reply must be sent by ${dataComFuso(aviso.novaData ?? aviso.prazoDeUmMes, aviso.fuso)}. The extension is communicated within one month of receipt (by ${prazoFmt}).</p>`,
      ],
    },
  };

  const escolhido = linhas[aviso.desfecho];
  const extras: string[] = [];
  if (base) extras.push(`  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">${escapeHtml(base)}</p>`);
  const corpo = `${escolhido.bloco.join("\n")}
${extras.join("\n")}
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">If you didn't make this request, ignore this email — no action is needed.</p>
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">PEDIDO:${shortId}</p>`;

  return {
    subject: escolhido.subject,
    html: `<!doctype html>
<html lang="en">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${NEUTROS_DE_SAIDA.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <p>Hello,</p>
${corpo}
</body>
</html>`,
    text: textoPuro(aviso, shortId, aviso.marca.nome, motivo, dentro),
  };
}

/** O texto puro — mesma língua e mesmo prazo condicional do HTML. */
function textoPuro(
  aviso: AvisoArt12,
  shortId: string,
  marca: string,
  motivo: string | null,
  dentro: boolean,
): string {
  const prazoFmt = dataComFuso(aviso.prazoDeUmMes, aviso.fuso);
  const cabecalho = `Personal data request #${shortId}, handled by ${marca}.`;
  const corpo: Record<DesfechoDoPedido, string[]> = {
    apagamento: [
      "Your request to erase personal data was fulfilled: your data was irreversibly deleted — the contact, the conversation and the support history.",
      dentro
        ? `Your request was fulfilled within one month of receipt (by ${prazoFmt}).`
        : `The one-month period from receipt ended on ${prazoFmt}; this notice follows the fulfillment of the request.`,
    ],
    recusa: [
      `Your request was NOT fulfilled. Reason: ${motivo ?? ""}`,
      `Notice sent within one month of receipt (by ${prazoFmt}).`,
    ],
    prorrogacao: [
      `Your request is still being processed and was extended. Reason: ${motivo ?? ""}`,
      `Reply expected by ${dataComFuso(aviso.novaData ?? aviso.prazoDeUmMes, aviso.fuso)}; extension communicated within one month (by ${prazoFmt}).`,
    ],
  };
  const cit = linhaDaBaseLegal(aviso.perfil);
  return [cabecalho, "", ...corpo[aviso.desfecho], "", cit ?? ""].filter(Boolean).join("\n");
}

/**
 * Manda o aviso pelo transporte que a instalação tiver (o mesmo roteador do
 * e-mail de exportação). NUNCA grava o endereço do titular no log:
 */
export async function sendAvisoArt12(aviso: AvisoArt12, to: string): Promise<{ messageId: string }> {
  const { subject, html, text } = montarAvisoArt12(aviso);
  const shortId = aviso.requestId.slice(0, 8);

  const result = await sendEmail({
    to,
    subject,
    html,
    text,
    fromName: aviso.marca.nome,
    tags: [
      { name: "kind", value: `lgpd_art12_${aviso.desfecho}` },
      { name: "request_short", value: shortId },
    ],
  });

  if (!result.ok) {
    if (result.error === "not_configured") {
      throw new EmailNotConfigured();
    }
    throw new EmailSendFailed(result.details ?? result.error ?? "unknown");
  }

  return { messageId: result.id ?? "unknown" };
}

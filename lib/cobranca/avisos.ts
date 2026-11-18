/**
 * AS FRASES DA RÉGUA (spec da cobrança do revendedor §7d). Uma frase por aviso,
 * no idioma da EMPRESA e com a data no FUSO dela. A mesma frase vai para a
 * Central (gravada como veio: a tela não passa título de aviso por t()) e para
 * o e-mail. Sem jargão: quem lê é o dono de uma loja, não um contador.
 */
import type { OrigemDaDivida } from "@/lib/cobranca/regua";
import type { AvisoDaRegua } from "@/lib/cobranca/vocabulario";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export type AssuntoDoAviso = AvisoDaRegua | "liberada";

export interface TextoDoAviso {
  readonly titulo: string;
  readonly corpo: string;
  readonly severidade: "info" | "warn" | "critical";
}

const FUSO_PADRAO = "America/Sao_Paulo";

/** "05/10" no fuso da empresa. Fuso ilegível gravado na org cai no padrão (RangeError do Intl). */
export function diaEMes(data: Date, idioma: Idioma, fuso: string | null): string {
  // O es do Intl ignora o "2-digit" do dia ("5/10"); o zero à esquerda é nosso.
  const formatar = (tz: string) => {
    const partes = new Intl.DateTimeFormat(idioma, { day: "2-digit", month: "2-digit", timeZone: tz }).formatToParts(data);
    const de = (tipo: string) => (partes.find((p) => p.type === tipo)?.value ?? "").padStart(2, "0");
    return `${de("day")}/${de("month")}`;
  };
  try {
    return formatar(fuso ?? FUSO_PADRAO);
  } catch {
    // ponytail: fuso inválido na coluna da org; o dia no fuso padrão é melhor que nenhum aviso.
    return formatar(FUSO_PADRAO);
  }
}

export function textoDoAviso(
  assunto: AssuntoDoAviso,
  o: { data: Date | null; origem: OrigemDaDivida; idioma: Idioma; fuso: string | null },
): TextoDoAviso {
  const t = (texto: string) => traduzir(texto, o.idioma);
  const comData = (texto: string) => t(texto).replace("{data}", o.data === null ? "" : diaEMes(o.data, o.idioma, o.fuso));
  switch (assunto) {
    case "trial_acabando":
      return {
        titulo: comData("Your free trial ends on {data}"),
        corpo: t("Subscribe in Plan and billing to keep using it without interruption."),
        severidade: "info",
      };
    case "venceu":
      return o.origem === "teste"
        ? {
            titulo: comData("Your free trial ended on {data}"),
            corpo: t("Subscribe in Plan and billing to keep using it. Without a subscription, the account is suspended in a few days."),
            severidade: "warn",
          }
        : {
            titulo: comData("We haven't detected the payment for {data}"),
            corpo: t("If you paid by bank slip (boleto), wait for clearance (up to 1 business day). If you haven't paid yet, use the payment link."),
            severidade: "warn",
          };
    case "suspende_em_breve":
      // Três destinos, três frases (#2753): quem nunca pagou nada recebe a
      // suspensão do teste, sem a tolerância de 5–30 dias do pagamento atrasado.
      return {
        titulo: comData("Your account will be suspended on {data}"),
        corpo: t(
          o.origem === "cancelamento"
            ? "You canceled the subscription. Subscribe again in Plan and billing to keep using it."
            : o.origem === "teste"
              ? "Your free trial ended and we haven't detected payment. Subscribe in Plan and billing before the suspension date to keep the account active."
              : "The suspension happens if the payment isn't confirmed by then. Pay through the link to avoid it.",
        ),
        severidade: "critical",
      };
    case "suspensa":
      return {
        titulo: o.origem === "teste" ? t("Account suspended: the free trial ended") : t("Account suspended for non-payment"),
        corpo: t(
          o.origem === "teste"
            ? "Your free trial ended without payment, so the account was suspended. Subscribe in Plan and billing to reactivate right away."
            : "The company starts working again on its own, right away, as soon as the payment is confirmed.",
        ),
        severidade: "critical",
      };
    case "liberada":
      return {
        titulo: t("Your account has been released"),
        corpo: t("We received the payment and everything is working again. Conversations that arrived during the suspension are in the Center, for review."),
        severidade: "info",
      };
  }
}

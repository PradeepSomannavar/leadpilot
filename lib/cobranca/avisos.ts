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

const TIMEZONE_DEFAULT = "America/Sao_Paulo";

export function diaEMes(data: Date, language: Idioma, timezone: string | null): string {
  const format = (tz: string) => {
    const parts = new Intl.DateTimeFormat(language, { day: "2-digit", month: "2-digit", timeZone: tz }).formatToParts(data);
    const of = (typeLocal: string) => (parts.find((p) => p.type === typeLocal)?.value ?? "").padStart(2, "0");
    return `${of("day")}/${of("month")}`;
  };
  try {
    return format(timezone ?? TIMEZONE_DEFAULT);
  } catch {
    return format(TIMEZONE_DEFAULT);
  }
}

export function textoDoAviso(
  subject: AssuntoDoAviso,
  o: { data: Date | null; origem: OrigemDaDivida; idioma: Idioma; fuso: string | null },
): TextoDoAviso {
  const t = (text: string) => traduzir(text, o.idioma);
  const withData = (textLocal: string) => t(textLocal).replace("{data}", o.data === null ? "" : diaEMes(o.data, o.idioma, o.fuso));
  switch (subject) {
    case "trial_acabando":
      return {
        titulo: withData("Your free trial ends on {data}"),
        corpo: t("Subscribe in Plan and billing to keep using it without interruption."),
        severidade: "info",
      };
    case "venceu":
      return o.origem === "teste"
        ? {
            titulo: withData("Your free trial ended on {data}"),
            corpo: t("Subscribe in Plan and billing to keep using it. Without a subscription, the account is suspended in a few days."),
            severidade: "warn",
          }
        : {
            titulo: withData("We haven't detected the payment for {data}"),
            corpo: t("If you paid by bank slip (boleto), wait for clearance (up to 1 business day). If you haven't paid yet, use the payment link."),
            severidade: "warn",
          };
    case "suspende_em_breve":
      return {
        titulo: withData("Your account will be suspended on {data}"),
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

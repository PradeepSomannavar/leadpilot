
import { tipoDeCasoLabel } from "@/lib/ai/case-copy";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import { TETOS_DO_TEXTO_DO_LEAD, sanitizarTextoDoLead } from "./sanitizar-texto-do-lead";

/** O rótulo que a cascata de LGPD grava no nome do contato anonimizado. */
export const ROTULO_DE_ANONIMIZADO = "Cliente Anonimizado";

export interface AvisoDeCaso {

  marca: string;

  idioma: Idioma;

  kind: string | null;
  /** `agent_cases.source`: 'agent' | 'guardrail_autofallback' (aberto em runtime). */
  source: string | null;
  title: string | null;
  summary: string | null;
  blocker: string | null;

  caseId: string;

  nomeDoCliente: string | null;

  link: string;

  respostaWhatsappHabilitada?: boolean;
  atualizacao?: { eventId: string; info: string; ask: string };
}

/** O primeiro token do nome — exceto no rótulo de anonimizado, que sai inteiro. */
export function primeiroNome(name: string | null | undefined): string | null {
  if (typeof name !== "string") return null;
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean === "") return null;
  if (clean.startsWith(ROTULO_DE_ANONIMIZADO)) return clean;
  return clean.split(" ")[0] ?? null;
}


export function montarAvisoDeCaso(notice: AvisoDeCaso): string {
  const t = (text: string): string => traduzir(text, notice.idioma);
  const failSafe = notice.source === "guardrail_autofallback";

  const rows: string[] = [`🔔 ${notice.marca}: ${t(notice.atualizacao ? "case update waiting for you" : "new case waiting for you")}`, ""];

  rows.push(`${t("Type")}: ${t(tipoDeCasoLabel(notice.kind ?? "outro"))}`);



  const subject = failSafe
    ? t("The AI promised something and got stuck")
    : sanitizarTextoDoLead(notice.title, TETOS_DO_TEXTO_DO_LEAD.title);
  if (subject) rows.push(`${t("Subject")}: ${subject}`);

  const customer = primeiroNome(notice.nomeDoCliente);
  if (customer) rows.push(`${t("Client")}: ${customer}`);

  const needs = sanitizarTextoDoLead(notice.summary, TETOS_DO_TEXTO_DO_LEAD.summary);
  if (needs) {

    if (failSafe) rows.push(t("(assembled automatically; check the conversation)"));
    rows.push(`${t("What the customer needs")}: ${needs}`);
  }

  const stuck = sanitizarTextoDoLead(notice.blocker, TETOS_DO_TEXTO_DO_LEAD.blocker);
  if (stuck) rows.push(`${t("Why the AI got stuck")}: ${stuck}`);

  if (notice.atualizacao) {
    const question = sanitizarTextoDoLead(notice.atualizacao.ask, TETOS_DO_TEXTO_DO_LEAD.blocker);
    const reply = sanitizarTextoDoLead(notice.atualizacao.info, TETOS_DO_TEXTO_DO_LEAD.summary);
    if (question) rows.push(`${t("Team question")}: ${question}`);
    if (reply) rows.push(`${t("New information from the customer")}: ${reply}`);
  }
  rows.push("", `${t("Open")}: ${notice.link}`, "");
  const cycle = notice.atualizacao ? `ATUALIZACAO ${notice.atualizacao.eventId} ` : "";
  if (notice.respostaWhatsappHabilitada) {
    rows.push(t("To guide the AI without talking to the customer directly, send:"));
    rows.push(`RESPONDER ${notice.caseId} ${cycle}<reply or decision>`);
    rows.push(t("To ask the AI to clarify something with the customer, send:"));
    rows.push(`PERGUNTAR ${notice.caseId} ${cycle}<question for the customer>`);
    rows.push(t("The AI uses your guidance and the history to continue the conversation."));
  } else {
    rows.push(t("Replying here doesn't reach the client — open the link to reply."));
  }

  return rows.join("\n");
}


export function montarAvisoDeTeste(input: {
  marca: string;
  idioma: Idioma;

  link: string;

  respostaWhatsappHabilitada?: boolean;
}): string {
  const t = (textLocal: string): string => traduzir(textLocal, input.idioma);
  return [
    `🔔 ${input.marca}: ${t("test alert")}`,
    "",
    t("If this message arrived, case alerts are configured and working."),
    "",
    t(
      "When the automatic conversation gets stuck, the subject type, the client's first name, what they need, and a link to open the conversation arrive here.",
    ),
    "",
    `${t("Open")}: ${input.link}`,
    "",
    input.respostaWhatsappHabilitada
      ? t(
          "To guide the AI, reply to a case alert with RESPONDER or PERGUNTAR, the case ID and your message. Replying to this test message reaches no one.",
        )
      : t("Replying here doesn't reach the client — open the link to reply."),
  ].join("\n");
}

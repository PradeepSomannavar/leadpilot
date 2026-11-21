/** O TEXTO DO AVISO DE CASO — puro, sem `env`, sem client, sem DOM. */
import { tipoDeCasoLabel } from "@/lib/ai/case-copy";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import { TETOS_DO_TEXTO_DO_LEAD, sanitizarTextoDoLead } from "./sanitizar-texto-do-lead";

/** O rótulo que a cascata de LGPD grava no nome do contato anonimizado. */
export const ROTULO_DE_ANONIMIZADO = "Cliente Anonimizado";

export interface AvisoDeCaso {
  /** O nome da marca já resolvido por `marcaDaSaida(orgId)`. */
  marca: string;
  /** O idioma da ORGANIZAÇÃO (`organizations.locale`), já normalizado. */
  idioma: Idioma;
  /** `agent_cases.kind` — vocabulário ABERTO, com fallback para "Outro". */
  kind: string | null;
  /** `agent_cases.source`: 'agent' | 'guardrail_autofallback' (aberto em runtime). */
  source: string | null;
  title: string | null;
  summary: string | null;
  blocker: string | null;
  /** Id completo do caso — o comando do WhatsApp precisa apontar sem ambiguidade. */
  caseId: string;
  /** `contacts.name` inteiro — o corte para o primeiro nome é feito aqui. */
  nomeDoCliente: string | null;
  /** O link já montado pelo servidor. É o ÚNICO link do texto. */
  link: string;
  /** Só ensina comandos quando a organização habilitou o opt-in. */
  respostaWhatsappHabilitada?: boolean;
  atualizacao?: { eventId: string; info: string; ask: string };
}

/** O primeiro token do nome — exceto no rótulo de anonimizado, que sai inteiro. */
export function primeiroNome(nome: string | null | undefined): string | null {
  if (typeof nome !== "string") return null;
  const limpo = nome.trim().replace(/\s+/g, " ");
  if (limpo === "") return null;
  if (limpo.startsWith(ROTULO_DE_ANONIMIZADO)) return limpo;
  return limpo.split(" ")[0] ?? null;
}

/** Monta a mensagem. Função total: nunca lança, nunca devolve vazio. */
export function montarAvisoDeCaso(aviso: AvisoDeCaso): string {
  const t = (texto: string): string => traduzir(texto, aviso.idioma);
  const failSafe = aviso.source === "guardrail_autofallback";

  const linhas: string[] = [`🔔 ${aviso.marca}: ${t(aviso.atualizacao ? "case update waiting for you" : "new case waiting for you")}`, ""];

  linhas.push(`${t("Type")}: ${t(tipoDeCasoLabel(aviso.kind ?? "outro"))}`);

  // No caso de fail-safe o `title` é fixo e genérico (o motor o escreve quando a
  // IA prometeu algo e não pôde cumprir) — a frase própria diz mais do que ele.
  const assunto = failSafe
    ? t("The AI promised something and got stuck")
    : sanitizarTextoDoLead(aviso.title, TETOS_DO_TEXTO_DO_LEAD.title);
  if (assunto) linhas.push(`${t("Subject")}: ${assunto}`);

  const cliente = primeiroNome(aviso.nomeDoCliente);
  if (cliente) linhas.push(`${t("Client")}: ${cliente}`);

  const precisa = sanitizarTextoDoLead(aviso.summary, TETOS_DO_TEXTO_DO_LEAD.summary);
  if (precisa) {
    // A ETIQUETA é a defesa barata contra phishing no caso de fail-safe:
    if (failSafe) linhas.push(t("(assembled automatically; check the conversation)"));
    linhas.push(`${t("What the customer needs")}: ${precisa}`);
  }

  const travou = sanitizarTextoDoLead(aviso.blocker, TETOS_DO_TEXTO_DO_LEAD.blocker);
  if (travou) linhas.push(`${t("Why the AI got stuck")}: ${travou}`);

  if (aviso.atualizacao) {
    const pergunta = sanitizarTextoDoLead(aviso.atualizacao.ask, TETOS_DO_TEXTO_DO_LEAD.blocker);
    const resposta = sanitizarTextoDoLead(aviso.atualizacao.info, TETOS_DO_TEXTO_DO_LEAD.summary);
    if (pergunta) linhas.push(`${t("Team question")}: ${pergunta}`);
    if (resposta) linhas.push(`${t("New information from the customer")}: ${resposta}`);
  }
  linhas.push("", `${t("Open")}: ${aviso.link}`, "");
  const ciclo = aviso.atualizacao ? `ATUALIZACAO ${aviso.atualizacao.eventId} ` : "";
  if (aviso.respostaWhatsappHabilitada) {
    linhas.push(t("To guide the AI without talking to the customer directly, send:"));
    linhas.push(`RESPONDER ${aviso.caseId} ${ciclo}<reply or decision>`);
    linhas.push(t("To ask the AI to clarify something with the customer, send:"));
    linhas.push(`PERGUNTAR ${aviso.caseId} ${ciclo}<question for the customer>`);
    linhas.push(t("The AI uses your guidance and the history to continue the conversation."));
  } else {
    linhas.push(t("Replying here doesn't reach the client — open the link to reply."));
  }

  return linhas.join("\n");
}

/** A MENSAGEM DO BOTÃO "ENVIAR AVISO DE TESTE". */
export function montarAvisoDeTeste(entrada: {
  marca: string;
  idioma: Idioma;
  /** O link já montado pelo servidor — a lista de casos desta instalação. */
  link: string;
  /** Com a opção ligada, o teste ensina que a resposta ao AVISO DO CASO funciona. */
  respostaWhatsappHabilitada?: boolean;
}): string {
  const t = (texto: string): string => traduzir(texto, entrada.idioma);
  return [
    `🔔 ${entrada.marca}: ${t("test alert")}`,
    "",
    t("If this message arrived, case alerts are configured and working."),
    "",
    t(
      "When the automatic conversation gets stuck, the subject type, the client's first name, what they need, and a link to open the conversation arrive here.",
    ),
    "",
    `${t("Open")}: ${entrada.link}`,
    "",
    entrada.respostaWhatsappHabilitada
      ? t(
          "To guide the AI, reply to a case alert with RESPONDER or PERGUNTAR, the case ID and your message. Replying to this test message reaches no one.",
        )
      : t("Replying here doesn't reach the client — open the link to reply."),
  ].join("\n");
}

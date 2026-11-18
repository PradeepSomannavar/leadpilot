"use client";
/**
 * OS AVISOS DA TELA — o invariante 6 do Sistema Vivo virando frase.
 *
 * *"A configuração mostra o estado EFETIVO, não só o que foi digitado."* Cada
 * bloco aqui existe porque, sem ele, uma instalação aceita a configuração, fica
 * verde e nunca entrega nada — e a pessoa não tem como descobrir por quê de
 * dentro desta tela.
 *
 * ## Por que as frases moram em TABELAS de módulo
 *
 * `tests/unit/i18n-espanhol-cobre-a-tela.test.ts` resolve `t(TABELA[chave])`
 * quando a tabela é um literal de objeto no topo do arquivo — e é assim que
 * cada uma das doze frases passa a ter espanhol COBRADO. Uma frase montada
 * dentro do componente escaparia da conta, e o espanhol dela ficaria faltando
 * em silêncio. As tabelas são RASAS (`Record<codigo, string>`) de propósito: o
 * resolvedor do guarda não desce em objeto aninhado.
 *
 * ## Por que os números ficam FORA da frase
 *
 * "7 de 20 avisos hoje" não pode ser uma chave de dicionário — ela teria uma
 * entrada por par de números. Os números são renderizados ao lado do texto
 * traduzido, e a frase traduzida nunca os contém.
 */
import Link from "next/link";
import { format } from "date-fns";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type { AvisoDaTela, CodigoDoEstadoDoAviso } from "@/lib/escalacao/estado-do-aviso";
import { ArrowSquareOut, Info, Warning, WarningOctagon } from "@/lib/ui/icons";

const TITULO_DO_ESTADO = {
  sem_conexao: "You haven't connected any number yet",
  so_canal_oficial: "Your current numbers can't be used to notify the team",
  oficial_sem_modelo: "Choose the approved template that carries the alert",
  sem_endereco_publico: "This system doesn't have an internet address yet",
  conexao_removida: "The connection that sent the alerts was removed",
  conexao_fora_do_ar: "The chosen connection is down",
  conexao_atende_clientes: "This is the same number that talks to your clients",
  casos_desligados: "No assistant is authorized to open cases",
  agente_assistido: "Your assistants only suggest replies",
  atendimento_externo: "This account's conversations are handled by another system",
  aquecimento: "This number is still warming up",
  descarte_acontecendo: "Replies to this number are ignored on purpose",
} as const satisfies Record<CodigoDoEstadoDoAviso, string>;

const CORPO_DO_ESTADO = {
  sem_conexao:
    "Connect a WhatsApp by scanning the QR code on the Connections screen. Alerts will go out through it.",
  so_canal_oficial:
    "Your current numbers only message people who talked to you in the last 24 hours, and none has an approved one-variable template to carry the alert. Create that template in the number's templates tab, under Connections, or connect a number by QR code.",
  oficial_sem_modelo:
    "Outside the 24-hour window, the chosen connection only sends approved templates. Choose one of its templates with a single variable below — the alert goes inside it. If there is none, create one in the number's templates tab, under Connections.",
  sem_endereco_publico:
    "The system's public address hasn't been configured yet, so the alert's link wouldn't open anything. Ask whoever installed it to set your domain's address.",
  conexao_removida:
    "Since the connection no longer exists, the alert turned itself off. Choose another connection below and turn it back on.",
  conexao_fora_do_ar:
    "Alerts wait for up to 24 hours, and if the connection doesn't come back, they turn into an alert in the Notification center.",
  conexao_atende_clientes:
    "Alerts will count toward that same number's daily limit. It works — but a number dedicated to alerts is safer.",
  casos_desligados:
    "Case alerts depend on this permission. Handoffs to human support can still alert the team, without enabling case opening.",
  agente_assistido:
    "An assistant in assisted mode doesn't open cases on its own. Handoff alerts depend on the conversation actually being handed to human support.",
  atendimento_externo:
    "An outside system handles this account's conversations, and it doesn't open cases here.",
  aquecimento:
    "A new number starts with few messages per day and gradually increases over about a month. That's what protects the number from being blocked by WhatsApp.",
  descarte_acontecendo:
    "Whoever replies to that number doesn't become a conversation, doesn't become a contact, and doesn't reach the CRM. That's how this feature works.",
} as const satisfies Record<CodigoDoEstadoDoAviso, string>;

/** O descarte com a opção "Responder casos por este WhatsApp" ligada. */
const DESCARTE_COM_COMANDOS = {
  titulo: "Regular messages from this number are ignored",
  corpo:
    "To guide the AI without talking to the customer directly, reply to the alert with RESPONDER, the case ID and your guidance. Use PERGUNTAR, the case ID and the question to ask the AI to clarify something with the customer. Other messages from this number are ignored.",
} as const;

/** Para onde o leigo vai resolver cada estado. Ausente = resolve nesta tela. */
const LINK_DO_ESTADO: Partial<Record<CodigoDoEstadoDoAviso, string>> = {
  sem_conexao: "/app/connections",
  so_canal_oficial: "/app/connections",
  oficial_sem_modelo: "/app/connections",
  conexao_fora_do_ar: "/app/connections",
  casos_desligados: "/app/ai/agents",
  agente_assistido: "/app/ai/agents",
};

const ROTULO_DO_LINK: Partial<Record<CodigoDoEstadoDoAviso, string>> = {
  sem_conexao: "Go to Connections",
  so_canal_oficial: "Go to Connections",
  oficial_sem_modelo: "Go to Connections",
  conexao_fora_do_ar: "Go to Connections",
  casos_desligados: "Go to assistants",
  agente_assistido: "Go to assistants",
};

function numero(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

export function AlertasDoAviso({ avisos }: { avisos: AvisoDaTela[] }) {
  const t = useT();
  const locale = useLocaleDeData();

  if (avisos.length === 0) return null;

  return (
    <div className="flex flex-col gap-3" data-testid="alertas-do-aviso">
      {avisos.map((aviso) => {
        const href = LINK_DO_ESTADO[aviso.codigo];
        const rotulo = ROTULO_DO_LINK[aviso.codigo];
        const comandos = aviso.codigo === "descarte_acontecendo" && aviso.dados?.comandos === 1;
        const Icone = aviso.bloqueia
          ? WarningOctagon
          : aviso.codigo === "aquecimento" || aviso.codigo === "descarte_acontecendo"
            ? Info
            : Warning;
        return (
          <div
            key={aviso.codigo}
            data-testid={`alerta-${aviso.codigo}`}
            data-bloqueia={aviso.bloqueia ? "sim" : "nao"}
            className={`flex items-start gap-3 rounded-lg border p-3 ${
              aviso.bloqueia
                ? "border-destructive/40 bg-destructive/5"
                : "border-border bg-muted/40"
            }`}
          >
            <Icone className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" weight="duotone" />
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {t(comandos ? DESCARTE_COM_COMANDOS.titulo : TITULO_DO_ESTADO[aviso.codigo])}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(comandos ? DESCARTE_COM_COMANDOS.corpo : CORPO_DO_ESTADO[aviso.codigo])}
              </p>

              {aviso.codigo === "aquecimento" ? (
                <p className="text-xs font-medium" data-testid="aquecimento-de-hoje">
                  {t("Today")}: {numero(aviso.dados?.enviadosHoje) ?? 0} /{" "}
                  {numero(aviso.dados?.teto) ?? 0} {t("messages on this number")}
                  {typeof aviso.dados?.fimEm === "string" ? (
                    <>
                      {" · "}
                      {t("warming up until")}{" "}
                      {format(new Date(aviso.dados.fimEm), "dd/MM", { locale })}
                    </>
                  ) : null}
                </p>
              ) : null}

              {aviso.codigo === "descarte_acontecendo" ? (
                <p className="text-xs font-medium" data-testid="descarte-de-hoje">
                  {numero(aviso.dados?.ignoradas) ?? 0} {t("messages have already been ignored")}
                  {typeof aviso.dados?.ultimaEm === "string" ? (
                    <>
                      {" · "}
                      {t("the last one on")}{" "}
                      {format(new Date(aviso.dados.ultimaEm), "dd/MM 'às' HH:mm", { locale })}
                    </>
                  ) : null}
                </p>
              ) : null}

              {href && rotulo ? (
                <Link
                  href={href}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {t(rotulo)}
                  <ArrowSquareOut className="h-3 w-3" />
                </Link>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

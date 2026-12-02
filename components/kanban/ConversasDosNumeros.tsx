"use client";

import Link from "next/link";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useConversasDosNumeros } from "@/hooks/leads/useConversasDosNumeros";
import type {
  ConversaDoNumero,
  LigacaoDoNumero,
  NumeroDoNegocio,
} from "@/app/api/v1/leads/[id]/conversas-e-ligacoes/route";
import { ChatCircle, Phone } from "@/lib/ui/icons";

export function ConversasDosNumeros({ leadId }: { leadId: string | null }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const { data, isLoading, isError } = useConversasDosNumeros(leadId);

  if (!leadId) return null;
  if (isError) {
    return (
      <p className="text-xs text-destructive" data-testid="numeros-com-erro">
        {t("I couldn't load the conversations and calls.")}
      </p>
    );
  }
  if (isLoading || !data) return null;

  const { numeros: numbers, conversas: conversations, ligacoes: calls } = data.data;
  const byId = new Map(numbers.map((n) => [n.contact_id, n]));

  if (conversations.length === 0 && calls.length === 0) {
    return (
      <p className="text-xs text-text-muted" data-testid="numeros-sem-historico">
        {t("No conversations or calls on the other numbers yet.")}
      </p>
    );
  }

  return (
    <div className="space-y-3" data-testid="conversas-dos-numeros">
      {conversations.length > 0 && (
        <section>
          <h4 className="mb-1 text-[11px] font-medium tracking-wide text-text-muted uppercase">
            {t("Conversations")} · {conversations.length}
          </h4>
          <ul className="space-y-1">
            {conversations.map((conversation) => (
              <li key={conversation.id} data-conversa={conversation.id}>
                <ConversationOfRow conversa={conversation} pessoa={byId.get(conversation.contact_id)} quando={when(conversation.ultima_em, tag)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {calls.length > 0 && (
        <section>
          <h4 className="mb-1 text-[11px] font-medium tracking-wide text-text-muted uppercase">
            {t("Calls")} · {calls.length}
          </h4>
          <ul className="space-y-1">
            {calls.map((call) => (
              <li
                key={call.id}
                data-ligacao={call.id}
                className="flex flex-wrap items-baseline gap-x-2 rounded-md border border-border bg-muted/30 px-2 py-1.5 text-xs"
              >
                <Phone size={13} weight="regular" className="shrink-0 text-text-muted" aria-hidden />
                <span className="min-w-0 truncate font-medium text-text">{nameOfPerson(call, byId)}</span>
                <span className="text-text-muted">{call.direcao === "inbound" ? t("Received") : t("Made")}</span>
                <span className={call.atendida ? "text-text-muted" : "text-destructive"}>
                  {call.em_andamento ? t("In progress") : call.atendida ? t("Answered") : t("Not answered")}
                </span>
                {call.duracao_ms !== null && call.atendida && (
                  <span className="text-text-muted tabular-nums">{duration(call.duracao_ms)}</span>
                )}
                <span className="ml-auto text-text-muted tabular-nums">
                  {when(call.comecou_em, tag)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ConversationOfRow({
  conversa: conversationLocal,
  pessoa: person,
  quando: data,
}: {
  conversa: ConversaDoNumero;
  pessoa: NumeroDoNegocio | undefined;
  quando: string | null;
}) {
  const t = useT();
  const preview = conversationLocal.previa?.trim();
  return (
    <Link
      href={`/app/inbox?id=${conversationLocal.id}`}
      className="group flex flex-wrap items-baseline gap-x-2 rounded-md border border-border bg-muted/30 px-2 py-1.5 text-xs transition-colors hover:border-primary/40 hover:bg-muted"
    >
      <ChatCircle size={13} weight="regular" className="shrink-0 text-text-muted" aria-hidden />
      <span className="min-w-0 truncate font-medium text-text">{person?.nome ?? "—"}</span>
      {person?.telefone && <span className="text-text-muted tabular-nums">{person.telefone}</span>}
      {preview && <span className="min-w-0 flex-1 truncate text-text-muted">{preview}</span>}
      {conversationLocal.nao_lidas > 0 && (
        <span
          className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground tabular-nums"
          aria-label={`${conversationLocal.nao_lidas} ${t("unread")}`}
        >
          {conversationLocal.nao_lidas}
        </span>
      )}
      {data && <span className="ml-auto shrink-0 text-text-muted tabular-nums">{data}</span>}
    </Link>
  );
}

function nameOfPerson(callLocal: LigacaoDoNumero, byIdLocal: Map<string, NumeroDoNegocio>): string {
  return byIdLocal.get(callLocal.contact_id)?.nome ?? "—";
}

function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function when(iso: string | null, tag: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(tag, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

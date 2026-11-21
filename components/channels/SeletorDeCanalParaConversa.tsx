"use client";
/** O seletor de canal de SAÍDA ao iniciar uma conversa nova (issue #2382). */
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useChannelSessions, type ChannelSession } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import {
  candidatosParaConversaNova,
  elegiveisParaConversaNova,
  rotuloDoTipoDeCanal,
} from "@/lib/channels/conversa-nova";
import { lerEstadoDoCanal, nomeDoCanal, rotuloDoEstadoDoCanal } from "@/lib/channels/estado";
import { phoneForDisplay } from "@/lib/channels/phone-variants";

/** O que o POST precisa para abrir (ou reabrir) a conversa do contato. */
export interface AlvoDeConversa {
  contact_id?: string;
  phone_number?: string;
  name?: string;
}

/** Tom do badge de estado — mesma régua dos badges do produto. */
const TOM: Record<string, "success" | "warning" | "error" | "neutral"> = {
  success: "success",
  warning: "warning",
  error: "error",
  neutral: "neutral",
};

interface PropsDoSeletor {
  /** Quem APARECE — já filtrado por `candidatosParaConversaNova`. */
  candidatos: ChannelSession[];
  abrindo: boolean;
  aoEscolher: (channel_session_id: string) => void;
  aoCancelar: () => void;
}

/**
 * Uma opção por linha: nome amigável, número, tipo/provedor e estado — os
 * quatro que a issue #2382 pede ver "para cada opção".
 */
function OpcaoDeCanal({
  canal,
  escolhido,
  elegivel,
  aoMudar,
}: {
  canal: ChannelSession;
  escolhido: boolean;
  elegivel: boolean;
  aoMudar: () => void;
}) {
  const t = useT();
  const nome = nomeDoCanal(canal, t);
  const numero = phoneForDisplay(canal.phone_number);
  const tipo = rotuloDoTipoDeCanal(canal.provider);
  const estado = lerEstadoDoCanal(canal.status);

  return (
    <label
      className={[
        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors",
        escolhido ? "border-primary bg-primary/5" : "border-border bg-background hover:bg-muted/60",
        !elegivel ? "cursor-not-allowed opacity-60" : "",
      ].join(" ")}
    >
      <input
        type="radio"
        name="canal-para-conversa-nova"
        value={canal.id}
        checked={escolhido}
        disabled={!elegivel}
        onChange={aoMudar}
        className="mt-1 shrink-0 accent-primary"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{nome}</span>
        {numero && numero !== nome && (
          <span className="block text-sm text-muted-foreground">{numero}</span>
        )}
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          {tipo && <span className="text-xs text-muted-foreground">{tipo}</span>}
          <Badge variant={TOM[estado.tom] ?? "neutral"} className="text-[11px] font-normal">
            {rotuloDoEstadoDoCanal(canal.status, t)}
          </Badge>
        </span>
      </span>
    </label>
  );
}

/**
 * O diálogo. Só é montado quando há escolha pendente, então a seleção nasce
 * preenchida com o primeiro canal elegível — "cancelar" não tem como deixar o …
 */
export function SeletorDeCanalParaConversa({
  candidatos,
  abrindo,
  aoEscolher,
  aoCancelar,
}: PropsDoSeletor) {
  const t = useT();
  const elegiveis = elegiveisParaConversaNova(candidatos);
  const [marcado, setMarcado] = useState<string | null>(null);

  // O marcado só vale se ainda for um canal elegível: a lista é assíncrona e
  // pode mudar (canal caiu) enquanto o diálogo está aberto.
  const ativo =
    marcado && elegiveis.some((c) => c.id === marcado) ? marcado : (elegiveis[0]?.id ?? null);

  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto) aoCancelar(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Choose the channel to start the conversation")}</DialogTitle>
          <DialogDescription>
            {t("The conversation is bound to the chosen channel, and the next messages go out through it.")}
          </DialogDescription>
        </DialogHeader>

        <div role="radiogroup" aria-label={t("Available channels")} className="space-y-2">
          {candidatos.map((canal) => (
            <OpcaoDeCanal
              key={canal.id}
              canal={canal}
              escolhido={ativo === canal.id}
              elegivel={elegiveis.some((e) => e.id === canal.id)}
              aoMudar={() => setMarcado(canal.id)}
            />
          ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={aoCancelar} disabled={abrindo}>
            {t("Cancel")}
          </Button>
          <Button
            onClick={() => { if (ativo) aoEscolher(ativo); }}
            disabled={!ativo || abrindo}
            aria-busy={abrindo}
          >
            {abrindo ? t("Opening…") : t("Start conversation")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * O fluxo completo: decidir se há escolha, abrir a conversa pelo canal certo e
 * devolver o diálogo pronto para renderizar.
 */
export function useConversaNovaComEscolhaDeCanal(opts: {
  aoAbrir: (conversationId: string) => Promise<void> | void;
}) {
  const t = useT();
  const canais = useChannelSessions();
  const [pendente, setPendente] = useState<AlvoDeConversa | null>(null);
  const [abrindo, setAbrindo] = useState(false);

  const candidatos = candidatosParaConversaNova(canais.data);

  /** A lista, garantida na hora de DECIDIR. */
  async function listaDeCanais(): Promise<ChannelSession[] | undefined> {
    if (canais.data) return canais.data;
    if (canais.isError) return undefined;
    return canais.refetch();
  }

  /** Faz o POST. Não mexe em `abrindo` — quem decide quando abrir manda nele. */
  async function executar(alvo: AlvoDeConversa, channelSessionId?: string) {
    try {
      const res = await fetch("/api/v1/conversations/open-with-contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...alvo,
          ...(channelSessionId ? { channel_session_id: channelSessionId } : {}),
        }),
      });
      const json = (await res.json()) as {
        data?: { conversation_id: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.conversation_id) {
        throw new Error(json.error?.message ?? t("Couldn't open the conversation."));
      }
      await opts.aoAbrir(json.data.conversation_id);
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Couldn't open the conversation."));
    }
  }

  async function iniciarConversa(alvo: AlvoDeConversa) {
    if (abrindo) return;
    setAbrindo(true);
    try {
      const lista = await listaDeCanais();
      const elegiveis = elegiveisParaConversaNova(candidatosParaConversaNova(lista));
      // Só há o que escolher com DOIS ou mais canais elegíveis — com um, a
      // escolha já está feita (critério de aceite: o fluxo segue direto).
      if (elegiveis.length > 1) {
        setPendente(alvo);
        return;
      }
      await executar(alvo, elegiveis[0]?.id);
    } finally {
      setAbrindo(false);
    }
  }

  function escolher(channelSessionId: string) {
    const alvo = pendente;
    setPendente(null);
    if (!alvo) return;
    setAbrindo(true);
    void executar(alvo, channelSessionId).finally(() => setAbrindo(false));
  }

  function cancelar() {
    if (!abrindo) setPendente(null);
  }

  return {
    iniciarConversa,
    /** Uma requisição em voo — quem renderiza desabilita o botão dela. */
    abrindo,
    /** Renderizar incondicionalmente; fica `null` quando não há escolha. */
    seletor: pendente ? (
      <SeletorDeCanalParaConversa
        candidatos={candidatos}
        abrindo={abrindo}
        aoEscolher={escolher}
        aoCancelar={cancelar}
      />
    ) : null,
  };
}

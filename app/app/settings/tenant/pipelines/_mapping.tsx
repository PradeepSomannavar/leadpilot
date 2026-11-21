"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useAgentMapping,
  useSaveAgentMapping,
  type EtapaDoFunil,
  type MapaDoAgente,
} from "@/hooks/pipelines/useAgentMapping";
import { LEAD_STAGES, type LeadStage } from "@/lib/agent-engine/agent/lead-state";
import { ApiError } from "@/lib/api/types";
import { ROTULO_DO_PASSO } from "@/lib/leads/agent-mapping";
import { ArrowRight, Warning } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

/**
 * Onde o dono do negócio diz ao agente para onde levar o card em cada momento do
 * atendimento.
 */

/** Sentinela do «não mover»: o Radix Select proíbe item com valor vazio. */
const SEM_ETAPA = "__sem_etapa__";

/** A âncora desta seção. A tela de etapas linka para cá quando o vínculo com o assistente trava a edição. */
export const ancoraDoMapeamento = (pipelineId: string) => `mapeamento-${pipelineId}`;

/**
 * Quando cada passo acontece, em linguagem de quem atende — não é uma segunda
 * tradução do nome (esse vem inteiro de `ROTULO_DO_PASSO`, fonte única), é a …
 */
const QUANDO_ACONTECE: Readonly<Record<LeadStage, string>> = {
  new: "the person just reached out and no one has replied yet",
  contacted: "the agent has already replied for the first time",
  qualifying: "the agent is figuring out what the person needs",
  qualified: "the agent has already understood the need",
  negotiating: "conversation about price, proposal, or scheduling",
  won: "the person closed",
  lost: "the person gave up or stopped responding",
} as const;

/** As etapas que este passo pode receber — a regra da API escrita como ausência. */
function serveParaOPasso(passo: LeadStage, etapa: EtapaDoFunil): boolean {
  if (passo === "won") return etapa.is_won;
  if (passo === "lost") return etapa.is_lost;
  return !etapa.is_won && !etapa.is_lost;
}

export function opcoesDoPasso(
  passo: LeadStage,
  etapas: EtapaDoFunil[],
  mapa: MapaDoAgente,
): EtapaDoFunil[] {
  const ocupadasPorOutros = new Set(
    LEAD_STAGES.filter((p) => p !== passo)
      .map((p) => mapa[p])
      .filter((id): id is string => id !== null),
  );
  return etapas.filter((e) => !ocupadasPorOutros.has(e.id) && serveParaOPasso(passo, e));
}

/**
 * Por que a lista está vazia — lista vazia muda é o pior desfecho possível:
 * o usuário conclui que a tela está quebrada.
 */
export function motivoDaListaVazia(
  passo: LeadStage,
  etapas: EtapaDoFunil[],
  t: (texto: string) => string = (texto) => texto,
): string {
  if (etapas.some((e) => serveParaOPasso(passo, e))) {
    // Sem direção ("acima"): o passo que segura a etapa pode estar em qualquer
    // linha, inclusive abaixo desta.
    return t(
      "The stages that would work for this step are already being used by other steps. Free one of them up to be able to choose it here.",
    );
  }
  if (passo === "won") {
    return t(
      "This pipeline has no stage marked as closing, so there's nowhere to move the card when the person closes. Mark a stage as «this is where the client closes» in «Stages of this pipeline».",
    );
  }
  if (passo === "lost") {
    return t(
      "This pipeline has no stage marked as lost, so there's nowhere to move the card when the person gives up. Mark a stage as «this is where the client gives up» in «Stages of this pipeline».",
    );
  }
  return t(
    "This pipeline only has closing and lost stages, so there's no regular stage to receive the card at this step. Create the stages in between in «Stages of this pipeline».",
  );
}

/**
 * A lacuna se conserta na seção de ETAPAS, e não aqui — é quando vale mostrar o
 * link para lá.
 */
export function conserteNasEtapas(passo: LeadStage, etapas: EtapaDoFunil[]): boolean {
  return !etapas.some((e) => serveParaOPasso(passo, e));
}

/** ⚠️ NEM TODA MENSAGEM DO SERVIDOR É TEXTO DE TELA. */
export function mensagemDeErro(
  e: unknown,
  t: (texto: string) => string = (texto) => texto,
): string {
  if (e instanceof ApiError) {
    if (e.status === 409 || e.status === 422) return t(e.message);
    if (e.status === 401)
      return t("Your session expired. Sign in again to save your choices.");
    if (e.status === 403)
      return t("You don't have permission to change this pipeline's settings.");
  }
  return t("Couldn't save right now. Try again in a moment.");
}

function iguais(a: MapaDoAgente, b: MapaDoAgente): boolean {
  return LEAD_STAGES.every((p) => a[p] === b[p]);
}

export function AgentMappingSection({
  pipelineId,
  ancoraEtapas,
}: {
  pipelineId: string;
  /** Onde o dono do funil cria a etapa que falta ou marca a de fechamento/perda. */
  ancoraEtapas: string;
}) {
  const t = useT();
  const consulta = useAgentMapping(pipelineId);
  const salvar = useSaveAgentMapping(pipelineId);
  const [rascunho, setRascunho] = useState<MapaDoAgente | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const ultimaLeitura = useRef(0);

  // ⚠️ TODA LEITURA NOVA DO SERVIDOR SUBSTITUI O RASCUNHO — inclusive a releitura
  // que o erro dispara.
  const { data, dataUpdatedAt } = consulta;
  useEffect(() => {
    if (!data || dataUpdatedAt === ultimaLeitura.current) return;
    ultimaLeitura.current = dataUpdatedAt;
    setRascunho(data.mapeamento);
  }, [data, dataUpdatedAt]);

  if (consulta.isError) {
    return (
      <p className="text-sm text-text-muted" data-testid="mapeamento-erro-leitura">
        {t("Couldn't load this pipeline's stages right now. Reload the page.")}
      </p>
    );
  }
  if (!data || !rascunho) {
    return (
      <p className="text-sm text-text-muted" data-testid="mapeamento-carregando">
        {t("Loading this pipeline's stages…")}
      </p>
    );
  }

  const etapas = data.etapas;
  const mudou = !iguais(rascunho, data.mapeamento);
  const gravando = salvar.isPending || consulta.isFetching;

  function escolher(passo: LeadStage, valor: string) {
    setErro(null);
    setRascunho((atual) =>
      atual ? { ...atual, [passo]: valor === SEM_ETAPA ? null : valor } : atual,
    );
  }

  function enviar() {
    if (!rascunho) return;
    setErro(null);
    // Os SETE passos, sempre — `null` explícito é "não mover", e a rota recusa
    // corpo parcial com 422.
    salvar.mutate(rascunho, {
      // Sucesso em toast, igual ao resto da tela (e do app). O ERRO fica inline
      // e persistente de propósito:
      onSuccess: () => toast.success(t("Choices saved.")),
      onError: (e) => setErro(mensagemDeErro(e, t)),
    });
  }

  return (
    <div
      className="scroll-mt-20 space-y-4"
      id={ancoraDoMapeamento(pipelineId)}
      data-testid={`mapeamento-${pipelineId}`}
    >
      <div className="space-y-1">
        {/* "O funil do agente" seria o nome óbvio e é o errado: a página inteira
            se chama Funis e trata dos funis do tenant. Duas coisas diferentes
            com o mesmo nome, na mesma tela, fazem o dono da clínica procurar um
            segundo funil que não existe. O título diz o que a seção FAZ. */}
        <h3 className="text-sm font-semibold">{t("Where the card goes at each step")}</h3>
        <p className="max-w-3xl text-sm leading-relaxed text-text-muted">
          {t(
            "When the agent moves the conversation forward, the client's card can move on its own in your pipeline. Choose which stage it goes to at each moment. Leaving it at «don't move» is a valid choice — the card stays where it is and the agent keeps working.",
          )}
        </p>
      </div>

      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {LEAD_STAGES.map((passo) => {
          const opcoes = opcoesDoPasso(passo, etapas, rascunho);
          // A etapa já escolhida some das opções DOS OUTROS passos, nunca das
          // suas — por isso lista vazia implica escolha nenhuma, e o Select …
          const escolhida = rascunho[passo];
          return (
            <li
              key={passo}
              className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-4"
              data-testid={`passo-${passo}`}
            >
              <div className="min-w-0 sm:w-64">
                <p className="text-sm font-medium">{t(ROTULO_DO_PASSO[passo])}</p>
                <p className="text-xs text-text-muted">{t(QUANDO_ACONTECE[passo])}</p>
              </div>
              <ArrowRight
                size={16}
                className="hidden shrink-0 text-text-muted sm:block"
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                {opcoes.length === 0 ? (
                  <p className="text-xs leading-relaxed text-text-muted" data-testid={`vazio-${passo}`}>
                    {motivoDaListaVazia(passo, etapas, t)}
                    {/* O ciclo se fecha aqui: o mapeamento APONTA a lacuna, a
                        seção de etapas RESOLVE. Sem o link, o texto acima é um
                        diagnóstico que manda o usuário procurar sozinho a tela
                        que conserta — e a Task anterior mostrou que ele não
                        procura, desiste. */}
                    {conserteNasEtapas(passo, etapas) && (
                      <>
                        {" "}
                        <a
                          className="underline underline-offset-2"
                          href={`#${ancoraEtapas}`}
                          data-testid={`ir-para-etapas-${passo}`}
                        >
                          {t("Go to the pipeline stages")}
                        </a>
                        .
                      </>
                    )}
                  </p>
                ) : (
                  <Select
                    value={escolhida ?? SEM_ETAPA}
                    onValueChange={(v) => escolher(passo, v)}
                  >
                    <SelectTrigger
                      aria-label={`${t("Stage for")} «${t(ROTULO_DO_PASSO[passo])}»`}
                      data-testid={`etapa-${passo}`}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SEM_ETAPA}>{t("Don't move the card")}</SelectItem>
                      {opcoes.map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                          {e.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {erro && (
        <Card
          className="flex items-start gap-3 border-warning bg-warning-bg p-4"
          data-testid="mapeamento-erro"
        >
          <Warning size={18} className="mt-0.5 shrink-0 text-warning-fg" aria-hidden />
          <p className="text-sm leading-relaxed">
            {erro}{" "}
            {t(
              "The choices went back to what's currently saved — review and choose again.",
            )}
          </p>
        </Card>
      )}

      <div className="flex items-center justify-end gap-3">
        <Button onClick={enviar} disabled={!mudou || gravando} data-testid="salvar-mapeamento">
          {gravando ? t("Saving…") : t("Save these choices")}
        </Button>
      </div>
    </div>
  );
}

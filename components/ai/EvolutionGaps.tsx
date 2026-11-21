"use client";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { CheckCircle, Warning } from "@/lib/ui/icons";
import type { LeadStage } from "@/lib/agent-engine/agent/lead-state";
import type { EvolutionPayload } from "@/lib/ai/evolution/aggregate";
import { ROTULO_DO_PASSO } from "@/lib/leads/agent-mapping";

/**
 * Cada lacuna vira UMA frase que diz o problema e o conserto — número sem ação é
 * o "dado que não muda decisão" que a doutrina do sistema vivo proíbe.
 */

/** Os passos do atendimento em português de dono de negócio. */
function nomeiaPassos(steps: string[]): string {
  return steps.map((s) => ROTULO_DO_PASSO[s as LeadStage] ?? s).join(", ");
}

function plural(n: number, um: string, muitos: string): string {
  return n === 1 ? um : muitos;
}

interface Lacuna {
  chave: string;
  texto: string;
  href?: string;
  cta?: string;
}

/** ⚠️ A PROMESSA "VOCÊ MESMO ESCOLHE" NÃO VALE PARA GANHO E PERDA. */
function ressalvaDeFechamento(steps: string[]): string {
  const fechamento = steps.filter((s) => s === "won" || s === "lost");
  if (fechamento.length === 0) return "";
  const nomes = fechamento.map((s) => `«${ROTULO_DO_PASSO[s as LeadStage]}»`).join(" and ");
  return (
    ` ${nomes} ${plural(fechamento.length, "is an exception", "are exceptions")}: ${plural(fechamento.length, "it can only point", "they can only point")} for the closing or loss stage of the pipeline. If your pipeline doesn't have those stages, that's for whoever installed the system.`
  );
}

export function montaLacunas(gaps: EvolutionPayload["gaps"]): Lacuna[] {
  const out: Lacuna[] = [];

  for (const p of gaps.unmapped_agent_steps) {
    out.push({
      chave: `unmapped-${p.pipeline_name}`,
      // ⚠️ Este item NÃO afirma defeito, e isso é deliberado. A migration 0084 diz
      // com todas as letras que um passo sem etapa é estado LEGÍTIMO ("Em separação" …
      texto:
        `In the "${p.pipeline_name}" pipeline, ${p.steps.length} ${plural(p.steps.length, "conversation step has no", "conversation steps have no")} matching stage: ${nomeiaPassos(p.steps)}. When the agent reaches one of these steps, the customer's card doesn't move — it stays where it is. Sometimes that's intentional: not every pipeline needs a stage for every step. But if you expected to see these customers move on their own on the board, this is where the link is missing — and you choose, step by step, which stage the card goes to.${ressalvaDeFechamento(p.steps)}`,
      // ⚠️ ESTE LINK É O QUE FECHA O CICLO. Antes ele apontava para o quadro com o
      // verbo "Ver", porque não existia lugar nenhum no produto para escrever …
      href: "/app/settings/tenant/pipelines",
      cta: "Choose the stage for each step",
    });
  }

  if (gaps.knowledge_empty > 0) {
    out.push({
      chave: "knowledge-empty",
      texto:
        `${gaps.knowledge_empty} ${plural(gaps.knowledge_empty, "customer question didn't find", "customer questions didn't find")} an answer in your materials. These are the topics still to be written — each one is a conversation where the agent had to improvise or pass it on.`,
      href: "/app/ai/knowledge/sources",
      cta: "Open the knowledge base",
    });
  }

  if (gaps.knowledge_near_misses > 0) {
    out.push({
      chave: "knowledge-near",
      texto:
        `Of these, ${gaps.knowledge_near_misses} ${plural(gaps.knowledge_near_misses, "came close", "came close")}: there was similar material, but not similar enough for the agent to risk using it. Here the content probably already exists — it's just written in different words from the ones the customer uses. It's worth rewriting these materials with the questions the way they arrive.`,
      href: "/app/ai/knowledge/sources",
      cta: "Open the knowledge base",
    });
  }

  if (gaps.router_no_match > 0) {
    out.push({
      chave: "router-no-match",
      texto:
        `In ${gaps.router_no_match} ${plural(gaps.router_no_match, "conversa", "conversas")} the agent didn't know which conversation to route to and used the default one. If this keeps happening, that topic needs to be added to your number's router.`,
      href: "/app/ai/routers",
      cta: "Open the routers",
    });
  }

  if (gaps.router_failed > 0) {
    out.push({
      chave: "router-failed",
      texto:
        `In ${gaps.router_failed} ${plural(gaps.router_failed, "conversation whose reading failed", "conversations whose reading failed")} because of a technical problem, and it fell into the default conversation. This isn't configuration: it's the AI that didn't answer in time. If the number is high, it's worth checking the connection to the AI provider.`,
      href: "/app/ai/credentials",
      cta: "Check the AI connection",
    });
  }

  return out;
}

/**
 * A boa notícia é feita de TRÊS afirmações independentes, e cada uma precisa da
 * sua própria evidência …
 */
export function boaNoticia(buscas: number, decisoes: number, funis: number): string {
  const partes: string[] = [];
  if (buscas > 0) partes.push("every question found an answer in your materials");
  if (decisoes > 0) partes.push("every conversation found where to go");
  if (funis > 0) partes.push("every step of the conversation has a pipeline stage that receives it");

  const faltando: string[] = [];
  if (buscas === 0) faltando.push("nobody looked up your knowledge base");
  if (decisoes === 0) faltando.push("no conversation was routed");
  if (funis === 0) faltando.push("you don't have any pipeline set up yet");

  // Nenhuma evidência: a tela não tem o que elogiar, e dizer "nada travando"
  // seco seria elogio. Abre pelo motivo, não pela boa notícia.
  if (partes.length === 0) {
    return `It's not possible to say yet whether anything is stuck: ${faltando.join(", ")}. Come back after your agent has handled conversations.`;
  }
  const frase = `Nothing stuck in this period: ${partes.join(", ")}.`;
  if (faltando.length === 0) return frase;
  return `${frase} One caveat: ${faltando.join(", ")} — about that it's not possible to say whether it's fine or not.`;
}

export function EvolutionGaps({
  gaps,
  buscas,
  decisoes,
}: {
  gaps: EvolutionPayload["gaps"];
  /** Consultas à base no período — evidência da 1ª afirmação de `boaNoticia`. */
  buscas: number;
  /** Decisões de encaminhamento no período — evidência da 2ª afirmação. */
  decisoes: number;
}) {
  const lacunas = montaLacunas(gaps);

  if (lacunas.length === 0) {
    return (
      <Card className="flex items-start gap-3 p-5" data-testid="gaps-vazio">
        <CheckCircle size={20} className="mt-0.5 shrink-0 text-success-fg" aria-hidden />
        <p className="text-sm leading-relaxed">
          {boaNoticia(buscas, decisoes, gaps.pipelines_evaluated)}
        </p>
      </Card>
    );
  }

  return (
    <ul className="flex flex-col gap-3" data-testid="gaps-lista">
      {lacunas.map((l) => (
        <li key={l.chave}>
          <Card className="flex items-start gap-3 p-5">
            <Warning size={20} className="mt-0.5 shrink-0 text-warning-fg" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm leading-relaxed">{l.texto}</p>
              {l.href && (
                <Link
                  href={l.href}
                  className="mt-2 inline-block text-sm font-medium text-accent underline underline-offset-4"
                >
                  {l.cta}
                </Link>
              )}
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}

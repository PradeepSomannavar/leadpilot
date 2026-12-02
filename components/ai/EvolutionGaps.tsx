"use client";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { CheckCircle, Warning } from "@/lib/ui/icons";
import type { LeadStage } from "@/lib/agent-engine/agent/lead-state";
import type { EvolutionPayload } from "@/lib/ai/evolution/aggregate";
import { ROTULO_DO_PASSO } from "@/lib/leads/agent-mapping";


function namesSteps(steps: string[]): string {
  return steps.map((s) => ROTULO_DO_PASSO[s as LeadStage] ?? s).join(", ");
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

interface Gap {
  chave: string;
  texto: string;
  href?: string;
  cta?: string;
}

function caveatOfClosing(steps: string[]): string {
  const closing = steps.filter((s) => s === "won" || s === "lost");
  if (closing.length === 0) return "";
  const names = closing.map((s) => `«${ROTULO_DO_PASSO[s as LeadStage]}»`).join(" and ");
  return (
    ` ${names} ${plural(closing.length, "is an exception", "are exceptions")}: ${plural(closing.length, "it can only point", "they can only point")} for the closing or loss stage of the pipeline. If your pipeline doesn't have those stages, that's for whoever installed the system.`
  );
}

export function montaLacunas(gaps: EvolutionPayload["gaps"]): Gap[] {
  const out: Gap[] = [];

  for (const p of gaps.unmapped_agent_steps) {
    out.push({
      chave: `unmapped-${p.pipeline_name}`,
      texto:
        `In the "${p.pipeline_name}" pipeline, ${p.steps.length} ${plural(p.steps.length, "conversation step has no", "conversation steps have no")} matching stage: ${namesSteps(p.steps)}. When the agent reaches one of these steps, the customer's card doesn't move — it stays where it is. Sometimes that's intentional: not every pipeline needs a stage for every step. But if you expected to see these customers move on their own on the board, this is where the link is missing — and you choose, step by step, which stage the card goes to.${caveatOfClosing(p.steps)}`,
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

export function boaNoticia(searches: number, decisions: number, pipelines: number): string {
  const parts: string[] = [];
  if (searches > 0) parts.push("every question found an answer in your materials");
  if (decisions > 0) parts.push("every conversation found where to go");
  if (pipelines > 0) parts.push("every step of the conversation has a pipeline stage that receives it");

  const missing: string[] = [];
  if (searches === 0) missing.push("nobody looked up your knowledge base");
  if (decisions === 0) missing.push("no conversation was routed");
  if (pipelines === 0) missing.push("you don't have any pipeline set up yet");

  if (parts.length === 0) {
    return `It's not possible to say yet whether anything is stuck: ${missing.join(", ")}. Come back after your agent has handled conversations.`;
  }
  const phrase = `Nothing stuck in this period: ${parts.join(", ")}.`;
  if (missing.length === 0) return phrase;
  return `${phrase} One caveat: ${missing.join(", ")} — about that it's not possible to say whether it's fine or not.`;
}

export function EvolutionGaps({
  gaps,
  buscas: searchesLocal,
  decisoes: decisionsLocal,
}: {
  gaps: EvolutionPayload["gaps"];
  buscas: number;
  decisoes: number;
}) {
  const gapsLocal = montaLacunas(gaps);

  if (gapsLocal.length === 0) {
    return (
      <Card className="flex items-start gap-3 p-5" data-testid="gaps-vazio">
        <CheckCircle size={20} className="mt-0.5 shrink-0 text-success-fg" aria-hidden />
        <p className="text-sm leading-relaxed">
          {boaNoticia(searchesLocal, decisionsLocal, gaps.pipelines_evaluated)}
        </p>
      </Card>
    );
  }

  return (
    <ul className="flex flex-col gap-3" data-testid="gaps-lista">
      {gapsLocal.map((l) => (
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

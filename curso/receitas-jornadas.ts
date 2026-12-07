import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { Niche } from "./jornada";
import dados from "./receitas-jornadas.json";

const RecipeSchema = z.object({
  jornada: z.string().regex(/^[a-z0-9-]+$/), pessoa: z.string().min(1),
  cenas: z.array(z.object({ id: z.string(), mensagem: z.string().min(1), resposta: z.string(), resposta_observada: z.boolean().optional(),
    acao_humana: z.enum(["need_lead_info", "escalate", "resolved"]).optional(),
    responde_ao_caso: z.boolean().optional(),
    tarefa_status: z.enum(["pending", "in_progress", "done", "cancelled"]).optional(),
    superficie: z.enum(["conversa", "nota", "passagem", "agenda", "negocio", "caso", "tarefa", "configuracao-externa", "fonte-externa"]) }).strict()),
}).strict();
export const recipes = z.array(RecipeSchema).parse(dados);
export type Recipe = z.infer<typeof RecipeSchema>;
export type Story = Niche["jornadas"][number];
export const sceneKey = (journey: string, scene: string) => `demo-${journey}--historia--${scene}`;
export function readStories() {
  const directory = path.join(path.dirname(new URL(import.meta.url).pathname), "demonstracoes");
  return readdirSync(directory).filter((f) => f.endsWith(".json")).sort()
    .flatMap((f) => Niche.parse(JSON.parse(readFileSync(path.join(directory, f), "utf8"))).jornadas);
}
export function storyId(journey: string, entity: number) {
  const n = recipes.findIndex((r) => r.jornada === journey);
  if (n < 0) throw new Error("jornada sem receita");
  return `deca0000-0000-4000-8000-${String((n + 1) * 100 + entity).padStart(12, "0")}`;
}

export const HUMAN_ACTION_LABEL = { need_lead_info: "I need info from the customer", escalate: "I can't — hand off to a human", resolved: "Complete" } as const;

export function caseProgression(recipe: Recipe, index: number) {
  let status: "awaiting_human" | "awaiting_lead" | "resolved" | "escalated" = "awaiting_human";
  const events: Array<{ cena: number; kind: string; actor_kind: "human" | "lead"; human_action?: "need_lead_info" | "escalate" | "resolved"; body: string }> = [];
  for (const [i, scene] of recipe.cenas.slice(0, index + 1).entries()) {
    if (scene.responde_ao_caso) {
      if (status !== "awaiting_lead") throw new Error("resposta ao caso sem pergunta pendente");
      events.push({ cena: i, kind: "lead_provided", actor_kind: "lead", body: scene.mensagem });
      status = "awaiting_human";
    }
    if (!scene.acao_humana || (i === index && scene.superficie === "caso")) continue;
    const action = scene.acao_humana;
    events.push({ cena: i, kind: "human_replied", actor_kind: "human", human_action: action, body: scene.resposta });
    status = action === "need_lead_info" ? "awaiting_lead" : action === "escalate" ? "escalated" : "resolved";
    events.push({ cena: i, kind: action === "need_lead_info" ? "lead_asked" : status, actor_kind: "human", body: scene.resposta });
  }
  return { status, fechado: status === "resolved" || status === "escalated", eventos: events };
}

export function requireScreenshotVersion(value: string | undefined): string {
  const version = value?.trim().replace(/^v/, "");
  if (!version) throw new Error("defina CURSO_VERSAO_FOTOS com a versão real do app fotografado");
  return version;
}

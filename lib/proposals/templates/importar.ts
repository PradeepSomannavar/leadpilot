// lib/proposals/templates/importar.ts
import { tool, type ModelMessage } from "ai";
import type pg from "pg";
import { z } from "zod";

import type { LlmEdgeConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import { VARIABLE_LABEL } from "../document/rotulos-das-variaveis";
import type { TemplateSection } from "./tipos";

const TEXT_MAXIMUM = 30_000;

const responseShape = {
  nome: z.string().min(1).max(200),
  secoes: z
    .array(
      z.object({
        id: z.string().max(60),
        title: z.string().max(200),
        body: z.string().max(20000),
        required: z.boolean(),
        conditional: z.boolean(),
      }),
    )
    .min(1)
    .max(40),
};

function idNormalized(raw: string, used: Set<string>): string {
  const base =
    raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^([0-9])/, "s_$1")
      .slice(0, 36) || "secao";
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
  used.add(id);
  return id;
}

function system(): string {
  const vocabulary = Object.entries(VARIABLE_LABEL)
    .map(([path, label]) => `{{${path}}} = ${label}`)
    .join("; ");
  return (
    `You turn the commercial proposal a company already uses into a reusable TEMPLATE, calling the propor_modelo tool. Split the text into sections in the order they appear, keeping the company's wording. Replace with a {{path}} variable not only the data of ONE specific customer (name of a person or company, amounts, dates, time frames, addresses, quantities), but also everything that CHANGES FROM ONE PROJECT TO ANOTHER: the list of pages ({{scope.pages_list}}), the features ({{scope.features_list}}), the integrations ({{scope.integrations_list}}), the types of item or service covered, what the customer provides ({{scope.content.client_provided_list}}) and what the company provides ({{scope.content.provider_provided_list}}), what's included ({{included.list}}), what isn't ({{excluded.list}}) and the project goal ({{project.objective}}). Neutral examples: for a website, the list of pages and the integrations vary; for an automation, the triggers, actions and integrated systems vary; for a system, the modules, user profiles and flows vary. Use this vocabulary first: ${vocabulary}. Total amount → {{investment.total_formatted}}; time frame → {{schedule.estimated_days}}; validity → {{commercial_terms.validity_days}}. If you need a variable outside the vocabulary, use {{scope.name_in_snake_case}}. Sections not every customer gets (optional modules like blog, members area, rentals, specific integrations): conditional=true and required=false. Keep the company's wording in everything that's fixed (introduction, methodology, warranty, terms). Never make up content that isn't in the text. The template's name describes the type of proposal (e.g.: 'Company website'), never the customer's name.`
  );
}

export async function generateTemplateFromText(input: {
  texto: string;
  pool: pg.Pool;
  cfg: LlmEdgeConfig;
  tenantId: string;
}): Promise<{ nome: string; sections: TemplateSection[]; sectionOrder: string[] } | null> {
  const messages: ModelMessage[] = [
    {
      role: "user",
      content:
        `The company's proposal text:

${input.texto.slice(0, TEXT_MAXIMUM)}

ALWAYS call the propor_modelo tool, with the whole template.`,
    },
  ];
  const { result } = await runModelCall(input.pool, input.cfg, {
    tenantId: input.tenantId,
    purpose: "proposal_template_import",
    system: system(),
    messages,
    tools: {
      propor_modelo: tool({ inputSchema: z.object(responseShape), execute: async (args) => args }),
    },
  });

  const call = result.toolCalls?.find((c: { toolName: string }) => c.toolName === "propor_modelo");
  if (!call) return null;
  const parsed = z.object(responseShape).safeParse((call as { input: unknown }).input);
  if (!parsed.success) return null;

  const used = new Set<string>();
  const sections: TemplateSection[] = parsed.data.secoes.map((s) => ({
    id: idNormalized(s.id || s.title, used),
    title: s.title.trim() || "Section",
    titleEs: null,
    body: s.body,
    bodyEs: null,
    required: s.required,
    conditional: s.conditional,
  }));
  return { nome: parsed.data.nome.trim(), sections, sectionOrder: sections.map((s) => s.id) };
}

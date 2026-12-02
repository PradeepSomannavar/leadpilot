
import { z } from "zod";

import { triggerConfigSchema, FOLLOWUP_FLOW_SURFACES, type TriggerConfig } from "./api-schemas";
import { flowGraphSchema, type FlowGraph, type FlowNode } from "./graph-schema";
import { randomId } from "@/lib/random-id";
import type { Idioma } from "@/lib/i18n/idiomas";

import { MAX_FOLLOWUP_FLOW_NAME } from "./nome-da-copia";


export const FORMATO_DO_ARQUIVO = "followup_flow" as const;

export const VERSAO_DO_FORMATO = 1 as const;


export const TAMANHO_MAXIMO_DO_ARQUIVO = 512 * 1024;

export const HANDOFF_POLICIES = ["pause", "cancel", "allow"] as const;

const namesSchema = z.record(z.string().uuid(), z.string().min(1).max(200));


export const referenciasSchema = z.strictObject({

  stages: namesSchema.optional(),

  templates: namesSchema.optional(),

  flows: namesSchema.optional(),

  event_types: namesSchema.optional(),
});
export type Referencias = z.infer<typeof referenciasSchema>;

export const arquivoDeFluxoSchema = z.strictObject({
  format: z.literal(FORMATO_DO_ARQUIVO),
  version: z.literal(VERSAO_DO_FORMATO),
  exported_at: z.string().max(40).optional(),
  flow: z.strictObject({
    name: z.string().trim().min(1).max(MAX_FOLLOWUP_FLOW_NAME),
    surface: z.enum(FOLLOWUP_FLOW_SURFACES).optional(),
    handoff_policy: z.enum(HANDOFF_POLICIES).default("pause"),

    send_when_assigned: z.boolean().default(false),
    trigger_config: triggerConfigSchema.default({ kind: "manual" }),
    graph: flowGraphSchema,
  }),
  references: referenciasSchema.optional(),
});
export type ArquivoDeFluxo = z.infer<typeof arquivoDeFluxoSchema>;


export interface FluxoParaExportar {
  name: string;
  surface: string | null;
  handoff_policy: string;
  send_when_assigned?: boolean | null;
  trigger_config: unknown;
  graph: FlowGraph;
}


export interface NomesDaOrigem {
  stages: Map<string, string>;
  templates: Map<string, string>;
  flows: Map<string, string>;
  event_types: Map<string, string>;
}




export interface IdsCitados {
  stages: Set<string>;
  templates: Set<string>;
  users: Set<string>;
  flows: Set<string>;
  event_types: Set<string>;
}

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function idsCitados(graph: FlowGraph, trigger: TriggerConfig | null): IdsCitados {
  const ids: IdsCitados = {
    stages: new Set(),
    templates: new Set(),
    users: new Set(),
    flows: new Set(),
    event_types: new Set(),
  };
  for (const node of graph.nodes) {
    switch (node.type) {
      case "move_lead":
        if (UUID_RX.test(node.config.stage_id)) ids.stages.add(node.config.stage_id);
        break;
      case "condition":
        for (const check of node.config.checks) {
          if (
            check.field === "lead_stage" &&
            typeof check.value === "string" &&
            UUID_RX.test(check.value)
          ) {
            ids.stages.add(check.value);
          }
        }
        break;
      case "action":
        if (node.config.mode === "template") ids.templates.add(node.config.template_id);
        if (node.config.mode === "ai_message" && node.config.fallback_template_id) {
          ids.templates.add(node.config.fallback_template_id);
        }
        break;
      case "internal_task":
        if (typeof node.config.atribuir_a === "object")
          ids.users.add(node.config.atribuir_a.usuario_id);
        break;
      case "end":
        if (
          node.config.ao_finalizar?.tipo === "proximo_fluxo" &&
          UUID_RX.test(node.config.ao_finalizar.fluxo)
        ) {
          ids.flows.add(node.config.ao_finalizar.fluxo);
        }
        break;
      default:
        break;
    }
  }
  if (trigger?.kind === "stage_change") ids.stages.add(trigger.params.stage_id);
  if (trigger?.kind === "appointment_no_show") {
    for (const id of trigger.params?.event_type_ids ?? []) ids.event_types.add(id);
  }
  return ids;
}



function mapForRecord(
  ids: Set<string>,
  names: Map<string, string>,
): Record<string, string> | undefined {
  const recordLocal: Record<string, string> = {};
  for (const id of ids) {
    const nameLocal = names.get(id);
    if (nameLocal) recordLocal[id] = nameLocal.slice(0, 200);
  }
  return Object.keys(recordLocal).length > 0 ? recordLocal : undefined;
}


export function montarArquivoDeFluxo(
  flowLocal: FluxoParaExportar,
  namesLocal: NomesDaOrigem,
  now: Date,
): ArquivoDeFluxo {
  const triggerLocal = triggerConfigSchema.safeParse(flowLocal.trigger_config ?? { kind: "manual" });
  const trigger_config: TriggerConfig = triggerLocal.success ? triggerLocal.data : { kind: "manual" };
  const handoff = (HANDOFF_POLICIES as readonly string[]).includes(flowLocal.handoff_policy)
    ? (flowLocal.handoff_policy as (typeof HANDOFF_POLICIES)[number])
    : "pause";
  const surface = (FOLLOWUP_FLOW_SURFACES as readonly string[]).includes(flowLocal.surface ?? "")
    ? (flowLocal.surface as (typeof FOLLOWUP_FLOW_SURFACES)[number])
    : undefined;

  const cited = idsCitados(flowLocal.graph, trigger_config);
  const references: Referencias = {};
  const stages = mapForRecord(cited.stages, namesLocal.stages);
  const templates = mapForRecord(cited.templates, namesLocal.templates);
  const flows = mapForRecord(cited.flows, namesLocal.flows);
  const event_types = mapForRecord(cited.event_types, namesLocal.event_types);
  if (stages) references.stages = stages;
  if (templates) references.templates = templates;
  if (flows) references.flows = flows;
  if (event_types) references.event_types = event_types;

  return {
    format: FORMATO_DO_ARQUIVO,
    version: VERSAO_DO_FORMATO,
    exported_at: now.toISOString(),
    flow: {
      name: flowLocal.name.trim().slice(0, MAX_FOLLOWUP_FLOW_NAME) || "Flow",
      ...(surface ? { surface } : {}),
      handoff_policy: handoff,
      send_when_assigned: flowLocal.send_when_assigned === true,
      trigger_config,
      graph: flowLocal.graph,
    },
    ...(Object.keys(references).length > 0 ? { references } : {}),
  };
}


export function nomeDoArquivo(nameOfFlow: string): string {
  const base = nameOfFlow
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9 _-]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 60);
  return `${base || "fluxo"}.fluxo.json`;
}




export interface ContextoDaConta {
  stages: Map<string, string>;
  templates: Map<string, string>;

  users: Set<string>;
  flows: Map<string, string>;
  event_types: Map<string, string>;
}

export type CodigoDaPendencia =
  | "etapa_remapeada"
  | "etapa_nao_encontrada"
  | "modelo_remapeado"
  | "modelo_nao_encontrado"
  | "modelo_reserva_removido"
  | "responsavel_trocado"
  | "proximo_fluxo_removido"
  | "proximo_fluxo_remapeado"
  | "gatilho_trocado_para_manual";


export interface Pendencia {
  codigo: CodigoDaPendencia;
  bloqueia: boolean;

  no?: { id: string; label: string };

  referencia?: string;
}

export interface ResultadoDaImportacao {
  graph: FlowGraph;
  trigger_config: TriggerConfig;
  pendencias: Pendencia[];
}


function normalizeLocal(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

export function resolverPorNome(
  nameLocal2: string | undefined,
  fromNow: Map<string, string>,
): string | null {
  if (!nameLocal2) return null;
  const target = normalizeLocal(nameLocal2);
  const exact = [...fromNow].filter(([, n]) => normalizeLocal(n) === target);
  if (exact.length === 1) return exact[0]![0];
  if (exact.length > 1) return null;


  const [onlyStage] = nameLocal2.split(" · ");
  if (!onlyStage || onlyStage === nameLocal2) return null;
  const targetStage = normalizeLocal(onlyStage);
  const byStage = [...fromNow].filter(([, n]) => normalizeLocal(n.split(" · ")[0] ?? n) === targetStage);
  return byStage.length === 1 ? byStage[0]![0] : null;
}

type Resolution = { tipo: "mantido" } | { tipo: "remapeado"; id: string } | { tipo: "ausente" };

function resolve(
  id: string,
  fromNowLocal: Map<string, string>,
  namesOfOutside: Record<string, string> | undefined,
): Resolution {
  if (fromNowLocal.has(id)) return { tipo: "mantido" };
  const remapped = resolverPorNome(namesOfOutside?.[id], fromNowLocal);
  return remapped ? { tipo: "remapeado", id: remapped } : { tipo: "ausente" };
}


export function reconciliarComAConta(
  file: ArquivoDeFluxo,
  account: ContextoDaConta,
): ResultadoDaImportacao {
  const refs = file.references ?? {};
  const pendingItems: Pendencia[] = [];
  const inRef = (node: FlowNode) => ({ id: node.id, label: node.label });

  const nodes: FlowNode[] = file.flow.graph.nodes.map((node) => {
    switch (node.type) {
      case "move_lead": {
        const id = node.config.stage_id;
        if (!id.trim()) return node;
        const r = resolve(id, account.stages, refs.stages);
        if (r.tipo === "mantido") return node;
        if (r.tipo === "remapeado") {
          pendingItems.push({
            codigo: "etapa_remapeada",
            bloqueia: false,
            no: inRef(node),
            referencia: refs.stages?.[id],
          });
          return { ...node, config: { ...node.config, stage_id: r.id } };
        }
        pendingItems.push({
          codigo: "etapa_nao_encontrada",
          bloqueia: true,
          no: inRef(node),
          referencia: refs.stages?.[id],
        });
        return { ...node, config: { ...node.config, stage_id: "" } };
      }

      case "condition": {
        let changed = false;
        const checks = node.config.checks.map((check) => {
          if (
            check.field !== "lead_stage" ||
            typeof check.value !== "string" ||
            !UUID_RX.test(check.value)
          ) {
            return check;
          }
          const r = resolve(check.value, account.stages, refs.stages);
          if (r.tipo === "mantido") return check;
          if (r.tipo === "remapeado") {
            changed = true;
            pendingItems.push({
              codigo: "etapa_remapeada",
              bloqueia: false,
              no: inRef(node),
              referencia: refs.stages?.[check.value],
            });
            return { ...check, value: r.id };
          }


          pendingItems.push({
            codigo: "etapa_nao_encontrada",
            bloqueia: true,
            no: inRef(node),
            referencia: refs.stages?.[check.value],
          });
          return check;
        });
        return changed ? { ...node, config: { ...node.config, checks } } : node;
      }

      case "action": {
        if (node.config.mode === "template") {
          const id = node.config.template_id;
          const r = resolve(id, account.templates, refs.templates);
          if (r.tipo === "mantido") return node;
          if (r.tipo === "remapeado") {
            pendingItems.push({
              codigo: "modelo_remapeado",
              bloqueia: false,
              no: inRef(node),
              referencia: refs.templates?.[id],
            });
            return { ...node, config: { ...node.config, template_id: r.id } };
          }


          pendingItems.push({
            codigo: "modelo_nao_encontrado",
            bloqueia: true,
            no: inRef(node),
            referencia: refs.templates?.[id],
          });
          return node;
        }
        if (node.config.mode === "ai_message" && node.config.fallback_template_id) {
          const id = node.config.fallback_template_id;
          const r = resolve(id, account.templates, refs.templates);
          if (r.tipo === "mantido") return node;
          if (r.tipo === "remapeado") {
            pendingItems.push({
              codigo: "modelo_remapeado",
              bloqueia: false,
              no: inRef(node),
              referencia: refs.templates?.[id],
            });
            return { ...node, config: { ...node.config, fallback_template_id: r.id } };
          }


          pendingItems.push({
            codigo: "modelo_reserva_removido",
            bloqueia: false,
            no: inRef(node),
            referencia: refs.templates?.[id],
          });
          const { fallback_template_id: _removed, ...rest } = node.config;
          return { ...node, config: rest };
        }
        return node;
      }

      case "internal_task": {
        const targetLocal = node.config.atribuir_a;
        if (typeof targetLocal !== "object" || account.users.has(targetLocal.usuario_id)) return node;


        pendingItems.push({ codigo: "responsavel_trocado", bloqueia: false, no: inRef(node) });
        return { ...node, config: { ...node.config, atribuir_a: "dono_do_lead" } };
      }

      case "end": {
        const end = node.config.ao_finalizar;
        if (end?.tipo !== "proximo_fluxo") return node;
        const r = resolve(end.fluxo, account.flows, refs.flows);
        if (r.tipo === "mantido") return node;
        if (r.tipo === "remapeado") {
          pendingItems.push({
            codigo: "proximo_fluxo_remapeado",
            bloqueia: false,
            no: inRef(node),
            referencia: refs.flows?.[end.fluxo],
          });
          return {
            ...node,
            config: { ...node.config, ao_finalizar: { tipo: "proximo_fluxo", fluxo: r.id } },
          };
        }
        pendingItems.push({
          codigo: "proximo_fluxo_removido",
          bloqueia: false,
          no: inRef(node),
          referencia: refs.flows?.[end.fluxo],
        });
        return { ...node, config: { ...node.config, ao_finalizar: { tipo: "nada" } } };
      }

      default:
        return node;
    }
  });

  let trigger_config: TriggerConfig = file.flow.trigger_config;
  if (trigger_config.kind === "stage_change") {
    const id = trigger_config.params.stage_id;
    const r = resolve(id, account.stages, refs.stages);
    if (r.tipo === "remapeado") {
      pendingItems.push({
        codigo: "etapa_remapeada",
        bloqueia: false,
        referencia: refs.stages?.[id],
      });
      trigger_config = { ...trigger_config, params: { stage_id: r.id } };
    } else if (r.tipo === "ausente") {


      pendingItems.push({
        codigo: "gatilho_trocado_para_manual",
        bloqueia: true,
        referencia: refs.stages?.[id],
      });
      trigger_config = {
        kind: "manual",
        ...(trigger_config.cancel_on_reply !== undefined
          ? { cancel_on_reply: trigger_config.cancel_on_reply }
          : {}),
      };
    }
  } else if (trigger_config.kind === "appointment_no_show") {
    const requests = trigger_config.params?.event_type_ids ?? [];
    const fromNowLocal2: string[] = [];
    let missing = false;
    for (const id of requests) {
      const r = resolve(id, account.event_types, refs.event_types);
      if (r.tipo === "mantido") fromNowLocal2.push(id);
      else if (r.tipo === "remapeado") fromNowLocal2.push(r.id);
      else missing = true;
    }


    if (missing) {
      pendingItems.push({ codigo: "gatilho_trocado_para_manual", bloqueia: true });
      trigger_config = {
        kind: "manual",
        ...(trigger_config.cancel_on_reply !== undefined
          ? { cancel_on_reply: trigger_config.cancel_on_reply }
          : {}),
      };
    } else if (requests.length > 0) {
      trigger_config = { ...trigger_config, params: { event_type_ids: fromNowLocal2 } };
    }
  }

  return { graph: { ...file.flow.graph, nodes }, trigger_config, pendencias: pendingItems };
}


export function nomeDoImportado(original: string, occupied: Iterable<string>): string {
  const taken = new Set(occupied);
  const root = original.trim().slice(0, MAX_FOLLOWUP_FLOW_NAME) || "Imported flow";
  if (!taken.has(root)) return root;
  for (let n = 1; n < 1000; n++) {
    const suffix = n === 1 ? " (importado)" : ` (importado ${n})`;
    const nameLocal3 =
      root.length + suffix.length <= MAX_FOLLOWUP_FLOW_NAME
        ? root + suffix
        : root.slice(0, MAX_FOLLOWUP_FLOW_NAME - suffix.length) + suffix;
    if (!taken.has(nameLocal3)) return nameLocal3;
  }
  return `${root.slice(0, 71)} ${randomId().slice(0, 8)}`.slice(0, MAX_FOLLOWUP_FLOW_NAME);
}


const LOCALE_OF_ZOD: Record<Idioma, () => { localeError: z.core.$ZodErrorMap }> = {
  en: z.locales.en,
};


export function zodNoIdioma(language: Idioma): { error: z.core.$ZodErrorMap } {
  // ponytail: locale `pt` do Zod é português de Portugal («Demasiado pequeno»); troque por mapa próprio se alguém tropeçar.
  return { error: LOCALE_OF_ZOD[language]().localeError };
}


export function problemasDoArquivo(errorLocal: z.ZodError, limit = 20): string[] {
  return errorLocal.issues.slice(0, limit).map((issue) => {
    const pathLocal = issue.path.map(String).join(".");
    return pathLocal ? `${pathLocal}: ${issue.message}` : issue.message;
  });
}

import type { ComponentType } from "react";

import { Bell, Play, Clock, GitBranch, Brain, ChatCircle, ArrowsClockwise, PaperPlaneTilt, Flag, Question, PuzzlePiece, Funnel, Tag } from "@/lib/ui/icons";
import type { FlowNode, NodeType } from "@/lib/followup/graph-schema";
import { RESULTADOS_DO_FIM } from "@/lib/followup/vocabulario";
import { NOS_DA_SUPERFICIE } from "@/lib/followup/validate-publish";

/**
 * Visual identity per node type — shared by the palette (Task 6.2 increment 2)
 * and the custom node cards (increment 3).
 */
export interface NodeVisual {
  type: NodeType;
  paletteLabel: string;
  icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  /** Icon chip background + text. */
  chipClassName: string;
  /** Left accent border on the node card. */
  borderClassName: string;
  defaultLabel: string;
  defaultConfig: () => FlowNode["config"];
}

type ConditionRule = Extract<FlowNode, { type: "condition" }>["config"]["checks"][number];

/** The rule a condition node starts with and the one added by "+ Condition." */
export function regraEmBranco(): ConditionRule {
  return { field: "lead_stage", op: "eq", value: "" };
}

/**
 * New message node: AI, except for the return trigger — its default is fixed
 * text because greeting a returning customer does not need an LLM (and two voices …
 */
export function configPadraoDaAcao(triggerKind?: string): FlowNode["config"] {
  if (triggerKind === "inbound_after_silence") {
    return { mode: "text", body: "Set up this message." };
  }
  return { mode: "ai_message", prompt_hint: "Set up this step." };
}

export const NODE_VISUALS: Record<NodeType, NodeVisual> = {
  trigger: {
    type: "trigger",
    paletteLabel: "Trigger",
    icon: Play,
    chipClassName: "bg-accent-soft text-accent",
    borderClassName: "border-l-accent-500",
    defaultLabel: "Flow start",
    defaultConfig: () => ({}),
  },
  wait: {
    type: "wait",
    paletteLabel: "Wait",
    icon: Clock,
    chipClassName: "bg-info-bg text-info-fg",
    borderClassName: "border-l-info",
    defaultLabel: "Wait",
    defaultConfig: () => ({ mode: "fixed", duration_ms: 300_000 }),
  },
  condition: {
    type: "condition",
    paletteLabel: "Condition",
    icon: GitBranch,
    chipClassName: "bg-warning-bg text-warning-fg",
    borderClassName: "border-l-warning",
    defaultLabel: "Check condition",
    defaultConfig: () => ({ combinator: "and", checks: [regraEmBranco()] }),
  },
  ai_classify: {
    type: "ai_classify",
    paletteLabel: "Classify (AI)",
    icon: Brain,
    chipClassName: "bg-accent text-accent-foreground",
    borderClassName: "border-l-accent-700",
    defaultLabel: "Classify reply",
    defaultConfig: () => ({
// In Portuguese and describing the CRITERION: these names are the full definition
// the model receives to classify the reply (`followup-flow-classify`) …
      classes: ["Interested", "Not interested"],
      grace_timeout_ms: 900_000,
      target: "last_reply",
    }),
  },
  match_reply: {
    type: "match_reply",
    paletteLabel: "Response (text)",
    icon: ChatCircle,
    chipClassName: "bg-info-bg text-info-fg",
    borderClassName: "border-l-info",
    defaultLabel: "Match answer",
    defaultConfig: () => ({
      branches: [{ id: "br_sim", label: "Yes", op: "contains", pattern: "sim" }],
      grace_timeout_ms: 900_000,
    }),
  },
  repeat: {
    type: "repeat",
    paletteLabel: "Repeat",
    icon: ArrowsClockwise,
    chipClassName: "bg-warning-bg text-warning-fg",
    borderClassName: "border-l-warning",
    defaultLabel: "Repeat by answer",
    defaultConfig: () => ({ max_count: 12 }),
  },
  collect: {
    type: "collect",
    paletteLabel: "Question",
    icon: Question,
    chipClassName: "bg-info-bg text-info-fg",
    borderClassName: "border-l-info",
    defaultLabel: "New question",
    defaultConfig: () => ({ key: "novo_campo", label: "New question", type: "text", required: true, permite_correcao: true }),
  },
  skill: {
    type: "skill",
    paletteLabel: "Skill",
    icon: PuzzlePiece,
    chipClassName: "bg-accent-soft text-accent",
    borderClassName: "border-l-accent-500",
    defaultLabel: "Pull skill",
    defaultConfig: () => ({ skill_name: "nome-da-skill" }),
  },
  action: {
    type: "action",
    paletteLabel: "Action",
    icon: PaperPlaneTilt,
    chipClassName: "bg-success-bg text-success-fg",
    borderClassName: "border-l-success",
    defaultLabel: "Send message",
    defaultConfig: () => configPadraoDaAcao(),
  },
  internal_task: {
    type: "internal_task",
    paletteLabel: "Internal reminder",
    icon: Bell,
    chipClassName: "bg-warning-bg text-warning-fg",
    borderClassName: "border-l-warning",
    defaultLabel: "Create task (internal only)",
    defaultConfig: () => ({
      titulo: "Call {{contact.name}}",
      vence_em_dias: 1,
      atribuir_a: "dono_do_lead",
      prioridade: "medium",
    }),
  },
// #2065 — the two action types requested by the issue that do NOT communicate
// with the customer: move the card in the pipeline and save a tag.
  move_lead: {
    type: "move_lead",
    paletteLabel: "Move lead in the pipeline",
    icon: Funnel,
    chipClassName: "bg-info-bg text-info-fg",
    borderClassName: "border-l-info",
    defaultLabel: "Move card to a stage",
    defaultConfig: () => ({ stage_id: "" }),
  },
  edit_lead_tag: {
    type: "edit_lead_tag",
    paletteLabel: "Edit lead tag",
    icon: Tag,
    chipClassName: "bg-accent-soft text-accent",
    borderClassName: "border-l-accent-500",
    defaultLabel: "Save tag on the lead",
    defaultConfig: () => ({ tags: [] }),
  },
  end: {
    type: "end",
    paletteLabel: "End",
    icon: Flag,
    chipClassName: "bg-error-bg text-error-fg",
    borderClassName: "border-l-error",
    defaultLabel: "Flow end",
    defaultConfig: () => ({ outcome: "exhausted" }),
  },
};

/** The follow-up editor palette: only nodes executed by the CLOCK engine. */
export const NODE_VISUAL_LIST = NOS_DA_SUPERFICIE.followup.map((type) => NODE_VISUALS[type]);

type ConfigOf<T extends NodeType> = Extract<FlowNode, { type: T }>["config"];

/** "15 min," with a space — matching the wait card, which showed "5 min" while this showed "15min." */
function minutes(ms: number): string {
  return `${Math.round(ms / 60_000)} min`;
}

/** One-line summary of a node's config — shown as the card subtitle. */
export function describeNodeConfig(
  type: NodeType,
  config: FlowNode["config"],
// `t` is REQUIRED. It used to be optional with an identity default, which left
// two cards from another branch (repeat and match reply) without …
  t: (text: string) => string,
): string {
  switch (type) {
    case "trigger":
      return t("Flow start");
    case "wait": {
      const c = config as ConfigOf<"wait">;
// Show the wait schedule on the card: without this, "1440 min" promised a
// message at the same time the next day, but the engine holds it until the next opening.
      return c.mode === "fixed"
        ? c.ate_o_horario
          ? `${minutes(c.duration_ms)} · ${t("business hours only")}`
          : minutes(c.duration_ms)
        : `${Math.round(c.min_ms / 60_000)}–${minutes(c.max_ms)} ${t("(adaptive)")}`;
    }
    case "condition": {
      const c = config as ConfigOf<"condition">;
// In one-output-per-rule mode, the combinator is NOT consulted (the rule does
// not vote; it routes).
      if (c.branching === "per_check")
        return `${c.checks.length} ${c.checks.length === 1 ? t("rule · one output per rule") : t("rules · one output per rule")}`;
      return `${c.checks.length} ${c.checks.length === 1 ? t("condition") : t("conditions")} · ${c.combinator === "and" ? t("AND") : t("OR")}`;
    }
// "grace" is the FIELD name, not a word meaningful to a store owner — and the
// same node's form already asked "Wait for a reply (minutes)." …
    case "ai_classify": {
      const c = config as ConfigOf<"ai_classify">;
      return `${c.classes.length} ${c.classes.length === 1 ? t("class · wait") : t("classes · wait")} ${minutes(c.grace_timeout_ms)}`;
    }
    case "match_reply": {
      const c = config as ConfigOf<"match_reply">;
      return `${c.branches.length} ${c.branches.length === 1 ? t("rule · wait") : t("rules · wait")} ${minutes(c.grace_timeout_ms)}${
        c.save_to
          ? ` · ${t("saves reply")}${c.if_exists === "skip" ? ` · ${t("skips if it already exists")}` : c.if_exists === "confirm" ? ` · ${t("confirms if it already exists")}` : ""}`
          : ""
      }`;
    }
    case "repeat": {
      const c = config as ConfigOf<"repeat">;
      return `${t("up to")} ${c.max_count} ${c.max_count === 1 ? t("round") : t("rounds")}`;
    }
    case "collect": {
      const c = config as ConfigOf<"collect">;
      return `${c.label} · ${c.required ? t("required") : t("optional")}`;
    }
    case "skill": {
      const c = config as ConfigOf<"skill">;
      return c.skill_name;
    }
    case "action": {
      const c = config as ConfigOf<"action">;
      if (c.mode === "ai_message") return c.prompt_hint;
      if (c.mode === "text") return c.body;
      return t("Fixed template");
    }
    case "internal_task": {
      const c = config as ConfigOf<"internal_task">;
      const deadline = c.vence_em_dias === 0 ? t("today") : `+${c.vence_em_dias}d`;
      return `${c.titulo} · ${deadline} · ${t("no message to the client")}`;
    }
// #2065 — the stage label (database name) does not belong here: the card says
// WHAT it does, and the form says WHERE TO, using the selected stage name.
    case "move_lead": {
      const c = config as ConfigOf<"move_lead">;
      return c.stage_id ? t("moves the card to another stage of the pipeline") : t("no destination stage");
    }
    case "edit_lead_tag": {
      const c = config as ConfigOf<"edit_lead_tag">;
      return c.tags.length ? c.tags.join(", ") : t("no tag chosen");
    }
    case "end": {
      const c = config as ConfigOf<"end">;
      return t(RESULTADOS_DO_FIM[c.outcome]);
    }
    default: {
      const exhaustive: never = type;
      return String(exhaustive);
    }
  }
}

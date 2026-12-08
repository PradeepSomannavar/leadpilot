import type { ComponentType } from "react";

import {
  Bell,
  Brain,
  CalendarCheck,
  EnvelopeSimple,
  FlowArrow,
  Funnel,
  Kanban,
  ListChecks,
  PaperPlaneTilt,
  Play,
  Signpost,
  Sparkle,
  Tag,
  UserCircle,
  UsersThree,
  WebhooksLogo,
} from "@/lib/ui/icons";

import { ACTION_LABELS, type ActionType } from "../../../_components/labels";

/**
 * A cara de cada caixa do designer — o MESMO vocabulário visual do construtor
 * de follow-up (`app/app/ai/followups/[id]/_components/nodes/nodeVisuals.ts`) …
 */
export interface BoxVisual {
  icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  chipClassName: string;
  borderClassName: string;
  /** Rótulo curto da paleta. O título da caixa é o rótulo completo da ação. */
  paleta: string;
}

const ACCENT = { chipClassName: "bg-accent-soft text-accent", borderClassName: "border-l-accent-500" };
const ACCENT_SOLIDO = { chipClassName: "bg-accent text-accent-foreground", borderClassName: "border-l-accent-700" };
const INFO = { chipClassName: "bg-info-bg text-info-fg", borderClassName: "border-l-info" };
const AVISO = { chipClassName: "bg-warning-bg text-warning-fg", borderClassName: "border-l-warning" };
const SUCESSO = { chipClassName: "bg-success-bg text-success-fg", borderClassName: "border-l-success" };

export const TRIGGER_VISUAL: BoxVisual = { icon: Play, paleta: "Trigger", ...ACCENT };
export const CONDITIONS_VISUAL: BoxVisual = { icon: Funnel, paleta: "Terms", ...AVISO };
/** O passo que hoje só nasce pela API: aparece, mas não está na paleta. */
export const AI_VISUAL: BoxVisual = { icon: Brain, paleta: "The AI decides", ...ACCENT_SOLIDO };

export const ACTION_VISUAL: Record<ActionType, BoxVisual> = {
  create_or_move_lead: { icon: Kanban, paleta: "Create/move lead", ...INFO },
  send_whatsapp_message: { icon: PaperPlaneTilt, paleta: "WhatsApp message", ...SUCESSO },
  send_email: { icon: EnvelopeSimple, paleta: "Send email", ...SUCESSO },
  send_ai_message: { icon: Sparkle, paleta: "Message by the AI", ...ACCENT_SOLIDO },
  add_tag: { icon: Tag, paleta: "Add tag", ...ACCENT },
  // A mesma etiqueta, na cor de AVISO: a caixa apaga em vez de acrescentar.
  remove_tag: { icon: Tag, paleta: "Remove tag", ...AVISO },
  assign_owner: { icon: UserCircle, paleta: "Assign agent", ...INFO },
  call_webhook: { icon: WebhooksLogo, paleta: "Notify another system", ...ACCENT },
  start_message_flow: { icon: FlowArrow, paleta: "Start follow-up", ...SUCESSO },
  create_task: { icon: Bell, paleta: "Internal task", ...AVISO },
  apply_task_plan: { icon: ListChecks, paleta: "Task plan", ...AVISO },
  // #3727 — a caixa que grava um dado em vez de falar: CalendarCheck porque o
  // dado é a data do COMPARECIMENTO, e INFO porque é escrita no card, não …
  set_lead_date_field: { icon: CalendarCheck, paleta: "Appointment date", ...INFO },
  // #2642 — o único destino que não é o lead: a EQUIPE. UsersThree porque quem
  // recebe é gente da casa (o WhatsApp cadastrado em Avisos), e SUCESSO …
  notify_team: { icon: UsersThree, paleta: "Message to the team", ...SUCESSO },
  // #3881 — a caixa que escolhe a FILA. Signpost porque setor é uma placa que
  // aponta para onde a conversa vai, e INFO porque é escrita no card (como …
  define_sector: { icon: Signpost, paleta: "Conversation department", ...INFO },
};

/** A ordem da paleta: a mesma do seletor "Adicionar ação" do editor de hoje. */
export const PALETTE_ACTIONS = Object.keys(ACTION_LABELS) as ActionType[];

export function actionVisual(tipo: string): BoxVisual {
  if (tipo === "ai_decide") return AI_VISUAL;
  return ACTION_VISUAL[tipo as ActionType] ?? { icon: Play, paleta: tipo, ...AVISO };
}

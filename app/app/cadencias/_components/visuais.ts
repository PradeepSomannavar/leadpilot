import type { ComponentType } from "react";

import type { CondicaoDoRamo, Passo, TipoDePasso } from "@/lib/cadencias/tipos";
import {
  CheckSquare,
  EnvelopeSimple,
  GitBranch,
  Hourglass,
  WhatsappLogo,
} from "@/lib/ui/icons";

export interface VisualDoPasso {
  rotulo: string;
  descricao: string;
  icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  /** Card header band — the color is what tells the type apart at a glance. */
  cabecalho: string;
  chip: string;
}

export const VISUAL_DO_PASSO: Record<TipoDePasso, VisualDoPasso> = {
  email: {
    rotulo: "Send email",
    descricao: "An email through the installation's transport, with lead variables.",
    icon: EnvelopeSimple,
    cabecalho: "bg-info-bg text-info-fg border-b-info/30",
    chip: "bg-info-bg text-info-fg",
  },
  espera: {
    rotulo: "Wait",
    descricao: "Waits a few business days before the next step.",
    icon: Hourglass,
    cabecalho: "bg-surface-elevated text-text border-b-border",
    chip: "bg-surface-elevated text-text-muted",
  },
  ramo: {
    rotulo: "If/then branch",
    descricao: "Splits the path based on the authorized email open.",
    icon: GitBranch,
    cabecalho: "bg-accent-soft text-accent border-b-accent/30",
    chip: "bg-accent-soft text-accent",
  },
  whatsapp: {
    rotulo: "Send WhatsApp",
    descricao: "Automatic WhatsApp message, if the lead has a phone number.",
    icon: WhatsappLogo,
    cabecalho: "bg-success-bg text-success-fg border-b-success/30",
    chip: "bg-success-bg text-success-fg",
  },
  tarefa: {
    rotulo: "Create task",
    descricao: "A task for the lead owner, with a due date.",
    icon: CheckSquare,
    cabecalho: "bg-warning-bg text-warning-fg border-b-warning/30",
    chip: "bg-warning-bg text-warning-fg",
  },
};

export const ORDEM_DOS_TIPOS: TipoDePasso[] = ["email", "espera", "ramo", "tarefa"];

type T = (text: string) => string;

export function plural(n: number, singular: string, multiple: string): string {
  return n === 1 ? singular : multiple;
}

export function descreverCondicao(c: CondicaoDoRamo, t: T): string {
  const deadline = `${t("within")} ${c.dentroDeDias} ${t(plural(c.dentroDeDias, "dia", "dias"))}`;
  switch (c.tipo) {
    case "abriu":
      return `${t("Opened the previous email")} ${c.vezes}+ ${t(plural(c.vezes, "vez", "vezes"))} ${deadline}`;
    case "clicou":
      return `${t("Clicked a link in the previous email")} ${deadline}`;
    case "respondeu":
      return `${t("Replied to the email")} ${deadline}`;
  }
}

/** The summary line that appears inside the card. */
export function resumirPasso(p: Passo, t: T): string {
  switch (p.tipo) {
    case "email":
      if (p.mesmaConversa) return `${t("Reply in the same thread")}${p.assunto ? ` · ${p.assunto}` : ""}`;
      return p.assunto.trim() || t("No subject");
    case "espera":
      return `${p.diasUteis} ${t(plural(p.diasUteis, "dia", "dias"))}`;
    case "ramo":
      return descreverCondicao(p.condicao, t);
    case "whatsapp":
      return p.mensagem.trim() || t("Message not written yet");
    case "tarefa":
      return p.titulo.trim() || t("Untitled task");
  }
}

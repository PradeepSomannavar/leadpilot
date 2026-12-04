

import type { Role } from "@/lib/auth/types";


export interface PoderDoPapel {

  texto: string;

  href: string;
}

export interface AjudaDoPapel {
  papel: Exclude<Role, "ai_operator">;

  resumo: string;
  poderes: readonly PoderDoPapel[];

  limites: readonly PoderDoPapel[];
}


const DESTINATION = {
  inbox: {
    texto: "See conversations and who's waiting",
    href: "/app/inbox",
  },
  kanban: {
    texto: "Follow deals on the board",
    href: "/app/kanban",
  },
  contatos: {
    texto: "Look up contacts and their history",
    href: "/app/contacts",
  },
  equipe: {
    texto: "See the team and availability",
    href: "/app/team",
  },
  casos: {
    texto: "See where the AI asked for help",
    href: "/app/ai/cases",
  },
  agentes: {
    texto: "Create or adjust the AI agent",
    href: "/app/ai/agents",
  },
  conhecimento: {
    texto: "Teach what the agent should know",
    href: "/app/ai/knowledge/sources",
  },
  etapas: {
    texto: "Rename stages and create fields",
    href: "/app/settings/tenant/pipelines",
  },
  conexoes: {
    texto: "Connect a channel",
    href: "/app/connections",
  },
} as const satisfies Record<string, PoderDoPapel>;


const TRACKS = [DESTINATION.inbox, DESTINATION.kanban, DESTINATION.contatos, DESTINATION.equipe];

export const AJUDA_POR_PAPEL: Record<
  Exclude<Role, "ai_operator">,
  AjudaDoPapel
> = {

  viewer: {
    papel: "viewer",
    resumo: "Follows what the team has already done. Doesn't configure operations.",
    poderes: TRACKS,
    limites: [DESTINATION.agentes, DESTINATION.etapas, DESTINATION.conexoes],
  },

  agent: {
    papel: "agent",
    resumo: "Serves in the Inbox and answers what's in the queue.",
    poderes: [...TRACKS, DESTINATION.casos],
    limites: [DESTINATION.agentes, DESTINATION.etapas, DESTINATION.conexoes],
  },

  manager: {
    papel: "manager",
    resumo: "Besides serving, builds the agent and adjusts the operation's vocabulary.",
    poderes: [
      ...TRACKS,
      DESTINATION.casos,
      DESTINATION.agentes,
      DESTINATION.conhecimento,
      DESTINATION.etapas,
    ],
    limites: [DESTINATION.conexoes],
  },


  admin: {
    papel: "admin",
    resumo: "Is responsible for the whole company, including the inbound channels.",
    poderes: [
      ...TRACKS,
      DESTINATION.casos,
      DESTINATION.agentes,
      DESTINATION.conhecimento,
      DESTINATION.etapas,
      DESTINATION.conexoes,
    ],
    limites: [],
  },
};


export function ajudaDoPapel(role: Role | string | null | undefined): AjudaDoPapel | null {
  if (!role || role === "ai_operator") return null;
  return (AJUDA_POR_PAPEL as Record<string, AjudaDoPapel>)[role] ?? null;
}

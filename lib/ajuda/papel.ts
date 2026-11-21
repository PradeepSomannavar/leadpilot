/** A AJUDA DIZ O QUE O PAPEL PODE FAZER (issue #3567, fatia F2). */

import type { Role } from "@/lib/auth/types";

/** Um poder (ou um limite) do papel, preso à tela do catálogo pelo `href`. */
export interface PoderDoPapel {
  /** Texto do item. É a CHAVE do dicionário — o português é a chave. */
  texto: string;
  /** Rota do catálogo que sustenta a frase. O teste confere o `minRole` dela. */
  href: string;
}

export interface AjudaDoPapel {
  papel: Exclude<Role, "ai_operator">;
  /** O alcance do papel em uma linha. */
  resumo: string;
  poderes: readonly PoderDoPapel[];
  /** O que o papel não abre — para a pessoa parar de procurar. */
  limites: readonly PoderDoPapel[];
}

/**
 * Os destinos citados. O `minRole` de cada um mora no catálogo
 * (`lib/navigation/catalogo.ts`), na entrada com o mesmo `href` — é por ele que …
 */
const DESTINO = {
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

/** O que TODO papel humano enxerga — por isso é a base, não uma repetição. */
const ACOMPANHA = [DESTINO.inbox, DESTINO.kanban, DESTINO.contatos, DESTINO.equipe];

export const AJUDA_POR_PAPEL: Record<
  Exclude<Role, "ai_operator">,
  AjudaDoPapel
> = {
  // `minRole` do catálogo ausente = `viewer`: a tela abre para qualquer membro.
  viewer: {
    papel: "viewer",
    resumo: "Follows what the team has already done. Doesn't configure operations.",
    poderes: ACOMPANHA,
    limites: [DESTINO.agentes, DESTINO.etapas, DESTINO.conexoes],
  },
  // O Atendente ganha os casos em que a IA passou para uma pessoa.
  agent: {
    papel: "agent",
    resumo: "Serves in the Inbox and answers what's in the queue.",
    poderes: [...ACOMPANHA, DESTINO.casos],
    limites: [DESTINO.agentes, DESTINO.etapas, DESTINO.conexoes],
  },
  // O Gerente monta o agente e ajusta o vocabulário da operação.
  manager: {
    papel: "manager",
    resumo: "Besides serving, builds the agent and adjusts the operation's vocabulary.",
    poderes: [
      ...ACOMPANHA,
      DESTINO.casos,
      DESTINO.agentes,
      DESTINO.conhecimento,
      DESTINO.etapas,
    ],
    limites: [DESTINO.conexoes],
  },
  // O Administrador alcança tudo dentro da empresa; os limites dele são de
  // PLATAFORMA (atualizar a instalação), que não é papel de tenant.
  admin: {
    papel: "admin",
    resumo: "Is responsible for the whole company, including the inbound channels.",
    poderes: [
      ...ACOMPANHA,
      DESTINO.casos,
      DESTINO.agentes,
      DESTINO.conhecimento,
      DESTINO.etapas,
      DESTINO.conexoes,
    ],
    limites: [],
  },
};

/**
 * O bloco do papel de quem está olhando. `null` quando não há papel (instalação
 * sem vínculo), quando o papel é `ai_operator` (papel de máquina) ou quando o …
 */
export function ajudaDoPapel(papel: Role | string | null | undefined): AjudaDoPapel | null {
  if (!papel || papel === "ai_operator") return null;
  return (AJUDA_POR_PAPEL as Record<string, AjudaDoPapel>)[papel] ?? null;
}

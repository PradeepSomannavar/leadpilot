/** O ÍNDICE DA AJUDA DENTRO DO PRODUTO (issue #3567, fatia F1). */

import type { NavMetadata } from "@/lib/navigation/catalogo";

export interface ItemDeAjuda {
  /** Texto do link. É a CHAVE do dicionário — o português é a chave. */
  texto: string;
  /** Rota interna (`/app/...`). O teste confere que a tela existe. */
  href: string;
  /** Uma linha dizendo QUANDO procurar isto — não o que a tela é. */
  detalhe: string;
}

export interface BlocoDeAjuda {
  titulo: string;
  itens: readonly ItemDeAjuda[];
  /** Só aparece para o dono do servidor (`platform_admins`). */
  soParaQuemInstala?: boolean;
}

export const BLOCOS_DE_AJUDA: readonly BlocoDeAjuda[] = [
  {
    titulo: "Start using",
    itens: [
      {
        texto: "Open the conversations",
        href: "/app/inbox",
        detalhe: "Every channel's conversations in one place, and who is waiting for you.",
      },
      {
        texto: "Move a deal through the pipeline",
        href: "/app/kanban",
        detalhe: "Which stage each opportunity is in and what is missing to close it.",
      },
      {
        texto: "Register the people who talk to you",
        href: "/app/contacts",
        detalhe: "The person's history, tags and consent.",
      },
      {
        texto: "Connect a channel",
        href: "/app/connections",
        detalhe: "Where messages come in: WhatsApp, Instagram and the other channels.",
      },
    ],
  },
  {
    titulo: "AI agent",
    itens: [
      {
        texto: "Create or adjust an agent",
        href: "/app/ai/agents",
        detalhe: "What it answers, when it hands over to a person and which information it decides with.",
      },
      {
        texto: "Teach it what it should know",
        href: "/app/ai/knowledge/sources",
        detalhe: "The documents and pages that feed its answers.",
      },
      {
        texto: "See where it could not cope",
        href: "/app/ai/cases",
        detalhe: "The conversations where the AI asked for help: that is where the fix comes from.",
      },
    ],
  },
  {
    titulo: "Your company",
    itens: [
      {
        texto: "Call the team",
        href: "/app/team",
        detalhe: "Who works here, with what role, and how many conversations each person can handle.",
      },
      {
        texto: "Rename the stages and create fields",
        href: "/app/settings/tenant/pipelines",
        detalhe: "The vocabulary your operation uses, instead of the default.",
      },
    ],
  },
  {
    titulo: "For whoever installs and maintains",
    soParaQuemInstala: true,
    itens: [
      {
        texto: "Update this installation",
        href: "/app/settings/atualizacao",
        detalhe: "The version running here, the one that already exists and what changes when updating.",
      },
    ],
  },
];

/** Os atalhos regulares são uma projeção da MESMA interface do menu. A porta
 * de instalação tem o gate próprio da página, fora do catálogo do tenant. */
export function blocosVisiveis(
  ehDonoDoServidor: boolean,
  destinos: readonly Pick<NavMetadata, "href">[],
): readonly BlocoDeAjuda[] {
  const visiveis = new Set(destinos.map((destino) => destino.href));
  return BLOCOS_DE_AJUDA.flatMap((bloco) => {
    if (bloco.soParaQuemInstala) return ehDonoDoServidor ? [bloco] : [];
    const itens = bloco.itens.filter((item) => visiveis.has(item.href));
    return itens.length ? [{ ...bloco, itens }] : [];
  });
}

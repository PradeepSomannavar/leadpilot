/** ONDE UM MÓDULO OPCIONAL APARECE depois de ligado. */
import type { ModuloOpcional } from "@/lib/instalacao/modulos";

import {
  GRUPO_NO_RODAPE,
  NAV_CATALOG,
  NAV_GROUPS,
  sobeAoMenuLateral,
  type NavMetadata,
} from "./catalogo";

export interface PortaDoModulo {
  href: string;
  /** Rótulo da porta, como o menu a escreve. */
  label: string;
  /** Primeiro passo: o GRUPO do menu ("CRM", "Agente de IA", "Configurações"…). */
  grupo: string;
  /**
   * Passo DO MEIO, quando a porta não sobe ao menu lateral e só se alcança pelo hub do grupo
   * ("Ver tudo em CRM"). Ausente = o grupo leva direto à porta.
   */
  hub?: string;
}

/**
 * O nome do grupo COMO O OPERADOR O LÊ no menu — e isso não é sempre
 * `group.label`.
 */
const GRUPO: ReadonlyMap<string, string> = new Map(
  NAV_GROUPS.map((g) => [g.id, (g.id === GRUPO_NO_RODAPE && g.hub?.label) || g.label]),
);

/**
 * Todas as portas do menu que este módulo acende, na ordem do menu. Vazio = o
 * módulo não cria porta — e vazio é a resposta honesta, não um palpite:
 */
/** O caminho até QUALQUER porta do catálogo, derivado — nunca escrito à mão. */
export function caminhoDaPorta(href: string): PortaDoModulo | null {
  const d = (NAV_CATALOG as readonly NavMetadata[]).find((x) => x.href === href);
  return d ? caminhoDe(d) : null;
}

function caminhoDe(d: NavMetadata): PortaDoModulo {
  {
      const grupo = NAV_GROUPS.find((g) => g.id === d.group);
      /**
       * ⚠️ O PASSO DO HUB. `sidebar` ausente significa "só no hub"
       * (`NavMetadata.sidebar`), e o filtro do menu lateral é …
       */
      const noRodape = d.group === GRUPO_NO_RODAPE;
      // LÊ a regra do menu lateral (`sobeAoMenuLateral`), em vez de copiar a condição dela — era
      // cópia antes, e cópia de regra diverge sem avisar.
      const precisaDoHub = !sobeAoMenuLateral(d, false) && !!grupo?.hub && !noRodape;
      return {
        href: d.href,
        label: d.label,
        grupo: GRUPO.get(d.group) ?? d.group,
        ...(precisaDoHub ? { hub: grupo!.hub!.label } : {}),
      };
  }
}

export function ondeOModuloAparece(modulo: ModuloOpcional): PortaDoModulo[] {
  return (NAV_CATALOG as readonly NavMetadata[]).filter((d) => d.modulo === modulo).map(caminhoDe);
}

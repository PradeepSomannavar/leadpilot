
import type { OptionalModule } from "@/lib/installation/modules";

import {
  FOOTER_GROUP,
  NAV_CATALOG,
  NAV_GROUPS,
  movesToSidebar,
  type NavMetadata,
} from "./catalogo";

export interface ModuleEntryPoint {
  href: string;

  label: string;

  grupo: string;

  hub?: string;
}


const GROUP: ReadonlyMap<string, string> = new Map(
  NAV_GROUPS.map((g) => [g.id, (g.id === FOOTER_GROUP && g.hub?.label) || g.label]),
);

/**
 * Todas as portas do menu que este módulo acende, na ordem do menu. Vazio = o
 * módulo não cria porta — e vazio é a resposta honesta, não um palpite:
 */
/** O caminho até QUALQUER porta do catálogo, derivado — nunca escrito à mão. */
export function entryPointPath(href: string): ModuleEntryPoint | null {
  const d = (NAV_CATALOG as readonly NavMetadata[]).find((x) => x.href === href);
  return d ? pathOf(d) : null;
}

function pathOf(d: NavMetadata): ModuleEntryPoint {
  {
      const group = NAV_GROUPS.find((g) => g.id === d.group);

      const inFooter = d.group === FOOTER_GROUP;


      const needsOfHub = !movesToSidebar(d, false) && !!group?.hub && !inFooter;
      return {
        href: d.href,
        label: d.label,
        grupo: GROUP.get(d.group) ?? d.group,
        ...(needsOfHub ? { hub: group!.hub!.label } : {}),
      };
  }
}

export function modulePlacement(module: OptionalModule): ModuleEntryPoint[] {
  return (NAV_CATALOG as readonly NavMetadata[]).filter((d) => d.modulo === module).map(pathOf);
}

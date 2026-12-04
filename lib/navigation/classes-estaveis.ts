
import { NAV_CATALOG, type NavGroupId } from "./catalogo";


export const CLASSES_DE_GRUPO: Readonly<Record<NavGroupId, string>> = Object.freeze({
  atendimento: "nav-grupo-atendimento",
  crm: "nav-grupo-crm",
  ia: "nav-grupo-ia",
  canais: "nav-grupo-canais",
  analise: "nav-grupo-analise",
  organizacao: "nav-grupo-organizacao",
});

const PREFIX_OF_ITEM = "nav-item-";


export function classeDoItem(href: string): string {
  const path = href.replace(/^\/app\/?/, "").replace(/\/+$/, "");
  const slug = path
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${PREFIX_OF_ITEM}${slug}`;
}

export function classeDoGrupo(id: NavGroupId): string {
  return CLASSES_DE_GRUPO[id];
}


export const CLASSES_DE_ITEM: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(NAV_CATALOG.map((destination) => [destination.href, classeDoItem(destination.href)])),
);

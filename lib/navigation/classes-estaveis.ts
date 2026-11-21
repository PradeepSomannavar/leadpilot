/** O CONTRATO DE CLASSES ESTÁVEIS DO MENU LATERAL (#4463, item 2). */
import { NAV_CATALOG, type NavGroupId } from "./catalogo";

/** Uma classe por grupo do menu — o alvo de `.nav-grupo-crm .rounded-md:hover`. */
export const CLASSES_DE_GRUPO: Readonly<Record<NavGroupId, string>> = Object.freeze({
  atendimento: "nav-grupo-atendimento",
  crm: "nav-grupo-crm",
  ia: "nav-grupo-ia",
  canais: "nav-grupo-canais",
  analise: "nav-grupo-analise",
  organizacao: "nav-grupo-organizacao",
});

const PREFIXO_DO_ITEM = "nav-item-";

/** `/app/ai/cases` → `nav-item-ai-cases`. */
export function classeDoItem(href: string): string {
  const caminho = href.replace(/^\/app\/?/, "").replace(/\/+$/, "");
  const slug = caminho
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${PREFIXO_DO_ITEM}${slug}`;
}

export function classeDoGrupo(id: NavGroupId): string {
  return CLASSES_DE_GRUPO[id];
}

/** O mapa href → classe de TODOS os destinos do catálogo, montado uma vez. */
export const CLASSES_DE_ITEM: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(NAV_CATALOG.map((destino) => [destino.href, classeDoItem(destino.href)])),
);

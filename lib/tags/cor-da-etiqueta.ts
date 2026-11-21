/** A COR DA ETIQUETA — paleta, validação e leitura (issue #1271, fatia S6 da #852). */
import { escolheAFrente } from "@/lib/branding/contraste";
import { ehHexValido, normalizarHex } from "@/lib/branding/rampa";

/**
 * Os oito tons, medidos. A ordem é a da fileira na tela: os dois claros (amarelo
 * e âmbar) abrem, porque são os que mais se aproximam entre si — e é na tela …
 */
export const PALETA_DE_ETIQUETAS: readonly string[] = [
  "#ffe629",
  "#ffb224",
  "#cf3716",
  "#00655a",
  "#0091ff",
  "#3e63dd",
  "#ab4aba",
  "#6f6f6f",
];

/** O NOME DE CADA TOM DA PALETA, e o teste que impede os dois divergirem. */
export const NOME_DO_TOM: Record<string, string> = {
  "#ffe629": "Yellow",
  "#ffb224": "Amber",
  "#cf3716": "Red",
  "#00655a": "Teal",
  "#0091ff": "Blue",
  "#3e63dd": "Indigo",
  "#ab4aba": "Purple",
  "#6f6f6f": "Gray",
};

/**
 * Os tons escurecidos na #2373, de → para. A cor é gravada como hex, então a
 * etiqueta pintada antes da troca continua com o tom antigo no banco;
 */
const TONS_SUBSTITUIDOS: Readonly<Record<string, string>> = {
  "#12a594": "#00655a",
  "#e54d2e": "#cf3716",
};

/** Etiqueta normalizada → cor. A chave é sempre `chaveDaEtiqueta`. */
export type CoresPorEtiqueta = Readonly<Record<string, string>>;

/**
 * A chave canônica de comparação, a MESMA da leitura do vocabulário no banco
 * (`lower(btrim(tag))`) e do filtro de contatos (`lib/contacts/tag-normalizada`). …
 */
export function chaveDaEtiqueta(tag: string): string {
  return tag.trim().toLowerCase();
}

/** A forma que o banco aceita: cerquilha e SEIS dígitos, minúsculo. */
export function normalizarCorDeEtiqueta(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const bruto = valor.trim();
  if (bruto === "" || !ehHexValido(bruto)) return null;
  try {
    const hex = normalizarHex(bruto);
    return TONS_SUBSTITUIDOS[hex] ?? hex;
  } catch {
    // `ehHexValido` já filtrou; este ramo existe para o dia em que `rampa`
    // mudar de régua — cor malformada degrada para "sem cor", nunca para erro.
    return null;
  }
}

/** `true` só para cor que o banco aceita depois de normalizada. */
export function corDeEtiquetaValida(valor: unknown): valor is string {
  return normalizarCorDeEtiqueta(valor) !== null;
}

/** O vocabulário cru de `organizations.settings` → as entradas que TÊM cor. */
export function etiquetasComCor(settings: unknown): { tag: string; cor: string }[] {
  const lista = (settings as Record<string, unknown> | null | undefined)?.["tags"];
  if (!Array.isArray(lista)) return [];

  const entradas: { tag: string; cor: string }[] = [];
  for (const entrada of lista) {
    if (typeof entrada !== "object" || entrada === null) continue;
    const objeto = entrada as Record<string, unknown>;
    if (typeof objeto["tag"] !== "string") continue;
    const nome = objeto["tag"].trim();
    const cor = normalizarCorDeEtiqueta(objeto["cor"]);
    if (nome === "" || cor === null) continue;
    entradas.push({ tag: nome, cor });
  }
  return entradas;
}

/** O mesmo vocabulário, agora indexado pela chave canônica do chip. */
export function coresDoVocabulario(settings: unknown): CoresPorEtiqueta {
  const mapa: Record<string, string> = {};
  for (const { tag, cor } of etiquetasComCor(settings)) {
    mapa[chaveDaEtiqueta(tag)] = cor;
  }
  return mapa;
}

/**
 * O estilo do chip quando a etiqueta tem cor: fundo na cor, texto escolhido por
 * `escolheAFrente` (a régua, com piso de 4,5 — issue #2373) e borda da mesma …
 */
export function estiloDoChip(cor: string | null | undefined): React.CSSProperties | undefined {
  const normalizada = normalizarCorDeEtiqueta(cor);
  if (normalizada === null) return undefined;
  return {
    backgroundColor: normalizada,
    borderColor: normalizada,
    color: escolheAFrente(normalizada),
  };
}

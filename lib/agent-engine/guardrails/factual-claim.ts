
import type { Resposta } from "@/lib/ai/decisao/cliente";


export const LIMIAR_AFIRMACAO = 0.7;

export const LIMIAR_SUPORTE = 0.3;
export const LIMIAR_CONTRADICAO = 0.7;

export type VereditoDaAfirmacao = "passa" | "contradiz" | "nao_esta_na_base";


export type MotivoDeNaoConferir =
  | "desligada"
  | "sem_evidencia"
  | "sem_frases"
  | "sem_credencial"
  | "outra_por_turno"
  | "falha";


export interface ConferenciaDeFato {

  estado: "observando" | "decidindo" | "nao_conferida";
  veredito: VereditoDaAfirmacao | "nao_conferido";
  motivo?: MotivoDeNaoConferir;

  frase: string | null;
  quantidadeDeFrases: number;

  pediu: boolean;
}




const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;
const SENTENCE_END = /(?<=[.!?;…])\s+|\n+/;
const LIST_MARKER = /^\s*(?:[-*•●▪–—]|\d+[.)])\s*/;
const LINK_ONLY = /^(?:https?:\/\/|www\.)\S+$/i;
const MARKED_LINK = /^\[[^\]]*\]\((?:https?:\/\/|www\.)[^)]+\)$/i;


export function ehPergunta(phrase: string): boolean {
  return /\?\s*$/.test(phrase);
}


export function ehSaudacao(phrase: string): boolean {
  const unaccented = phrase.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return /^(?:oi|ola|opa|e ai|bom dia|boa tarde|boa noite|boa sorte|obrigad[oa]|valeu|fala|hello|hi|hey|thanks|thank you|tchau|falou)[.!…\s]*$/.test(
    unaccented,
  );
}


export function ehSomenteUmLink(phrase: string): boolean {
  const compact = phrase.replace(/\s+/g, "");
  return LINK_ONLY.test(compact) || MARKED_LINK.test(compact);
}


export function saiPorRegraSimples(phrase: string): boolean {
  return ehPergunta(phrase) || ehSaudacao(phrase) || ehSomenteUmLink(phrase);
}


export function frasesParaConferir(candidate: string): string[] {
  const links: string[] = [];
  const masked = candidate.replace(LINK, (link) => {
    links.push(link);
    return `\u0000${links.length - 1}\u0000`;
  });
  const phrases: string[] = [];
  for (const rawValue of masked.split(SENTENCE_END)) {
    const withoutList = rawValue.replace(LIST_MARKER, "").trim();
    if (withoutList === "") continue;
    const phrase = withoutList.replace(/\u0000(\d+)\u0000/g, (_t, i: string) => links[Number(i)] ?? "");
    if (phrase.trim() === "" || saiPorRegraSimples(phrase)) continue;
    phrases.push(phrase.trim());
  }
  return phrases;
}





function probability(response: Resposta | undefined): number | null {
  if (response === undefined || response.tipo !== "noul") return null;
  return Number.isFinite(response.noul) ? response.noul : null;
}

const SEVERITY: Record<VereditoDaAfirmacao, number> = { passa: 0, nao_esta_na_base: 1, contradiz: 2 };

export interface ResultadoDoCalculo {

  ilegivel: boolean;

  veredito: VereditoDaAfirmacao | null;
  frase: string | null;
}




const VALUE = /(?<![\p{L}\p{N}])(?:r\$\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\p{L}\p{N}%])/giu;


function canonical(integer: string, decimals: string | undefined): string {
  const withoutSeparator = integer.replace(/[.,]/g, "");
  return decimals === undefined ? withoutSeparator : `${withoutSeparator}.${decimals}`;
}

interface FoundValue {

  valor: string;

  rotulo: string;
}


function labeledValues(text: string): FoundValue[] {
  const foundItems: FoundValue[] = [];
  let previousEnd = 0;
  for (const m of text.matchAll(VALUE)) {
    const label = text.slice(previousEnd, m.index);


    const cutoff = Math.max(
      label.lastIndexOf("\n"),
      label.lastIndexOf("·"),
      label.lastIndexOf(";"),
      label.lastIndexOf("|"),
    );
    foundItems.push({ valor: canonical(m[1]!, m[2]), rotulo: label.slice(cutoff + 1) });
    previousEnd = m.index + m[0].length;
  }
  return foundItems;
}


function labelItems(label: string): string[] {
  return label
    .split(/[·/|,;+()]|\s+\bou\b/i)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== "");
}


const ITEM_GLUE: ReadonlySet<string> = new Set([
  "as", "os", "um", "uma", "uns", "umas", "de", "do", "da", "dos", "das",
  "em", "no", "na", "nos", "nas", "num", "numa", "pelo", "pela", "pelos", "pelas",
  "por", "para", "com", "sem", "sobre", "entre", "e", "ou", "mas", "que", "se",
  "ao", "aos", "ate",

  "sai", "saiem", "custa", "custam", "vale", "valem", "fica", "ficam", "tem",
  "temos", "sera", "sao", "esta",
]);


function tokens(text: string): Set<string> {
  const cleaned = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return new Set(cleaned.split(/[^a-z0-9]+/).filter((t) => t.length >= 2));
}


function itemTokens(item: string): string[] {
  return [...tokens(item)].filter((t) => !ITEM_GLUE.has(t));
}


function nameMatches(item: string, excerpt: ReadonlySet<string>): boolean {
  if (excerpt.has(item)) return true;
  if (item.length < 4) return false;
  const withoutS = item.endsWith("s") ? item.slice(0, -1) : item;
  for (const name of excerpt) {
    if (name.length < 4) continue;
    const other = name.endsWith("s") ? name.slice(0, -1) : name;
    if (other === withoutS) return true;


    const slack = Math.abs(other.length - withoutS.length);
    if (slack <= 2 && (other.startsWith(withoutS) || withoutS.startsWith(other))) return true;
  }
  return false;
}


export function temBaseNumerica(phrase: string, evidence: string): boolean {
  const targets = labeledValues(phrase);
  if (targets.length === 0) return false;
  const excerpts = labeledValues(evidence);
  if (excerpts.length === 0) return false;
  for (const { valor: value, rotulo: label } of targets) {
    const withThisPrice = excerpts.filter((t) => t.valor === value);

    if (withThisPrice.length === 0) return false;
    const pools = withThisPrice.map((t) => tokens(t.rotulo));
    const items = labelItems(label).map(itemTokens).filter((names) => names.length > 0);

    if (items.length === 0) return false;
    for (const names of items) {
      if (!pools.some((b) => names.every((n) => nameMatches(n, b)))) return false;
    }
  }

  const lastValue = [...phrase.matchAll(VALUE)].at(-1);
  const tail = lastValue ? phrase.slice(lastValue.index + lastValue[0].length) : "";
  return itemTokens(tail).length === 0;
}


export function decidirAfirmacoes(
  phrases: readonly string[],
  responses: Readonly<Record<string, Resposta>>,
  evidence?: string,
): ResultadoDoCalculo {
  let worst: VereditoDaAfirmacao = "passa";
  let vetoPhrase: string | null = null;
  for (let i = 0; i < phrases.length; i += 1) {
    const claim = probability(responses[`claim_${i}`]);
    const supported = probability(responses[`supported_${i}`]);
    const contradicts = probability(responses[`contradicts_${i}`]);
    if (claim === null || supported === null || contradicts === null) {
      return { ilegivel: true, veredito: null, frase: null };
    }
    let ofThis: VereditoDaAfirmacao = "passa";
    if (contradicts > LIMIAR_CONTRADICAO) ofThis = "contradiz";
    else if (claim > LIMIAR_AFIRMACAO && supported < LIMIAR_SUPORTE) {


      ofThis =
        evidence !== undefined && temBaseNumerica(phrases[i] ?? "", evidence)
          ? "passa"
          : "nao_esta_na_base";
    }
    if (SEVERITY[ofThis] > SEVERITY[worst]) {
      worst = ofThis;
      vetoPhrase = phrases[i] ?? null;
    }
  }
  return { ilegivel: false, veredito: worst, frase: vetoPhrase };
}


export function renderVetoDeAfirmacao(verdict: VereditoDaAfirmacao, phrase: string | null): string {
  if (verdict === "contradiz") {
    return (
      `The consulted base says the opposite of "${phrase}". Don't send this claim: rephrase it from what's written in the material.`
    );
  }
  return (
    `This isn't in the consulted base: "${phrase}". Look up the material again or say you'll confirm before claiming it.`
  );
}

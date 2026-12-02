
import { isValidCpf } from "@/lib/legal/perfil-do-pais";

import type { ContactFlowFieldType } from "./graph-schema";


export interface CampoPendenteParaCaptura {
  key: string;
  label: string;
  type: ContactFlowFieldType;
  options?: string[] | undefined;
  question?: string | undefined;
}

export interface CapturaDeCampo {
  key: string;

  valor: string;

  bruto: string;
}

export type ResultadoDaLeitura =
  | { resultado: "respondeu"; captura: CapturaDeCampo }
  | { resultado: "desviou" }
  | { resultado: "ignorou" }
  | { resultado: "nao_identificado" };

function normalizeLocal(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const RE_DATA_BR = /\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b/;
const RE_DATA_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/;
const RE_WAVE =
  /^(ok|okay|blz|beleza|certo|ta|tá|entendi|entendido|vlw|valeu|obg|obrigado|obrigada|kkk+|rs+|haha+|hehe+|👍+|👌+|🙏+|❤️?|sim|nao|não|n|claro|isso|certo|beleza|depois eu vejo|vou ver|deixa eu ver|vou verificar)$/;


function onlyWords(text: string): string {
  return text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(textLocal: string): string[] {
  const n = onlyWords(normalizeLocal(textLocal));
  return n === "" ? [] : n.split(" ");
}


function contextOfField(field: CampoPendenteParaCaptura): string {
  return normalizeLocal(`${field.label} ${field.question ?? ""}`);
}

function containsContext(fieldLocal: CampoPendenteParaCaptura, normalizedText: string): boolean {
  const ctx = tokens(contextOfField(fieldLocal));
  return ctx.length > 0 && ctx.some((t) => t.length >= 3 && normalizedText.includes(t));
}


export function normalizarValorDoCampo(
  fieldLocal2: CampoPendenteParaCaptura,
  textLocal2: string,
  opts: { exigirContexto: boolean },
): CapturaDeCampo | null {
  const t = textLocal2.trim();
  if (t === "") return null;
  const n = normalizeLocal(t);
  const hasContext = containsContext(fieldLocal2, n);
  if (opts.exigirContexto && !hasContext) return null;

  switch (fieldLocal2.type) {
    case "date":
      return captureData(fieldLocal2, t, n, hasContext);
    case "number":
      return captureNumber(fieldLocal2, t, n, hasContext);
    case "boolean":
      return captureBoolean(fieldLocal2, t, n, hasContext);
    case "select":
      return captureSelect(fieldLocal2, t, n);
    case "cpf":
      return captureCpf(fieldLocal2, t);
    case "text":

      return null;
  }
}

function captureData(
  fieldLocal3: CampoPendenteParaCaptura,
  raw: string,
  n: string,
  anchored: boolean,
): CapturaDeCampo | null {
  const iso = RE_DATA_ISO.exec(n);
  if (iso) {
    const [, a, m, d] = iso;
    if (validData(Number(a), Number(m), Number(d))) {
      return { key: fieldLocal3.key, valor: `${a}-${m}-${d}`, bruto: raw };
    }
  }
  const br = RE_DATA_BR.exec(n);
  if (!br) return null;

  if (!anchored && tokens(raw).length > 6) return null;
  const day = Number(br[1]);
  const month = Number(br[2]);
  let year = Number(br[3]);
  if (year < 100) {
    const d = new Date();
    const century = Math.floor(d.getFullYear() / 100);
    year = century * 100 + year;
  }
  if (!validData(year, month, day)) return null;
  return {
    key: fieldLocal3.key,
    valor: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    bruto: raw,
  };
}

function validData(yearLocal: number, monthLocal: number, dayLocal: number): boolean {
  if (yearLocal < 1900 || yearLocal > 2100) return false;
  if (monthLocal < 1 || monthLocal > 12) return false;
  if (dayLocal < 1 || dayLocal > 31) return false;
  return true;
}


function captureCpf(fieldLocal4: CampoPendenteParaCaptura, rawLocal: string): CapturaDeCampo | null {
  for (const m of rawLocal.matchAll(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g)) {
    const digits = m[0].replace(/\D/g, "");
    if (isValidCpf(digits)) return { key: fieldLocal4.key, valor: digits, bruto: rawLocal };
  }
  return null;
}

function captureNumber(
  fieldLocal5: CampoPendenteParaCaptura,
  rawLocal2: string,
  n: string,
  anchoredLocal: boolean,
): CapturaDeCampo | null {
  const m = /(\d[\d.,]*)\s*(mil|k)?\b/i.exec(n);
  if (!m) return null;
  if (!anchoredLocal && tokens(rawLocal2).length > 4) return null;

  const ctx = contextOfField(fieldLocal5);
  const isYear = /\bano\b/.test(ctx);
  const hasThousand = (m[2] ?? "") !== "";

  let digitsLocal = m[1]!.replace(/\s/g, "");

  if (/,/.test(digitsLocal)) digitsLocal = digitsLocal.replace(/\./g, "").replace(",", ".");
  else digitsLocal = digitsLocal.replace(/\.(?=\d{3}\b)/g, "");
  let value = Number(digitsLocal);
  if (!Number.isFinite(value)) return null;
  if (hasThousand) value *= 1000;
  if (isYear) {


    if (hasThousand) return null;
    if (!Number.isInteger(value) || value < 1950 || value > 2100) return null;
    return { key: fieldLocal5.key, valor: String(value), bruto: rawLocal2 };
  }
  return { key: fieldLocal5.key, valor: String(value), bruto: rawLocal2 };
}

function captureBoolean(
  fieldLocal6: CampoPendenteParaCaptura,
  rawLocal3: string,
  n: string,
  hasContextLocal: boolean,
): CapturaDeCampo | null {


  if (!hasContextLocal && tokens(rawLocal3).length > 3) return null;
  const deal = /\b(nao|nunca|negativo|falso|sem)\b/.test(` ${n} `);


  const strong =
    /\b(sim|claro|isso|com certeza|positivo|verdadeiro|pode ser|exato|correto|ja tenho|ja possuo|eu tenho|eu possuo)\b/.test(
      ` ${n} `,
    );
  const withContext = hasContextLocal && /\b(tenho|possuo|sou)\b/.test(` ${n} `);

  if (deal) return { key: fieldLocal6.key, valor: "false", bruto: rawLocal3 };
  if (strong || withContext) return { key: fieldLocal6.key, valor: "true", bruto: rawLocal3 };
  return null;
}

function captureSelect(
  fieldLocal7: CampoPendenteParaCaptura,
  rawLocal4: string,
  n: string,
): CapturaDeCampo | null {
  const optionsLocal = fieldLocal7.options ?? [];
  if (optionsLocal.length === 0) return null;

  for (const option of [...optionsLocal].sort((a, b) => b.length - a.length)) {
    if (textoCitaAOpcao(n, option)) return { key: fieldLocal7.key, valor: option, bruto: rawLocal4 };
  }
  return null;
}


export function textoCitaAOpcao(textLocal3: string, optionLocal: string): boolean {
  const target = onlyWords(normalizeLocal(optionLocal));
  if (target === "") return false;
  const words = onlyWords(normalizeLocal(textLocal3));
  if (target.replace(/\s/g, "").length <= 2) return words === target;
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(words);
}


export function detectarDesvio(textLocal4: string): boolean {
  const n = normalizeLocal(textLocal4);
  if (n === "") return false;
  if (n.includes("?")) return true;
  return /\b(quanto|quantos|quanta|quantas|qual|quais|quando|onde|como|porque|por que|pode|poderia|gostaria|queria|quero|aceita|faz|consigo|da pra|tem como|voce[s]? tem|tem jeito)\b/.test(
    n,
  );
}


export function ehAcenoOuSilencio(textLocal5: string): boolean {
  const wordsLocal = onlyWords(textLocal5);
  if (wordsLocal === "") return true;
  return RE_WAVE.test(normalizeLocal(wordsLocal));
}


export function classificarInbound(
  fieldLocal8: CampoPendenteParaCaptura,
  textLocal6: string | null | undefined,
): ResultadoDaLeitura {
  const t = textLocal6 ?? "";
  if (t.trim() === "") return { resultado: "ignorou" };

  const capture = normalizarValorDoCampo(fieldLocal8, t, { exigirContexto: false });
  if (capture !== null) return { resultado: "respondeu", captura: capture };

  if (detectarDesvio(t)) return { resultado: "desviou" };
  if (ehAcenoOuSilencio(t)) return { resultado: "ignorou" };
  return { resultado: "nao_identificado" };
}


export function textoDaPergunta(fieldLocal9: CampoPendenteParaCaptura): string {
  const q = fieldLocal9.question?.trim();
  if (q !== undefined && q !== "") return q;
  const label = fieldLocal9.label.trim();
  if (label === "") return "Can you tell me more?";
  return label.endsWith("?") ? label : `${label}?`;
}


export function valorBateComTipo(fieldLocal10: CampoPendenteParaCaptura, valueLocal: unknown): boolean {
  const v = typeof valueLocal === "string" ? valueLocal.trim() : valueLocal;
  if (v === null || v === undefined || v === "") return false;
  const s = String(v).trim();
  switch (fieldLocal10.type) {
    case "number":

      return /\d/.test(s) && /^[\d.,\s]*(mil|k)?$/i.test(s.replace(/\s+/g, " ").trim());
    case "boolean":
      return /^(true|false|sim|nao|não|1|0)$/i.test(s);
    case "date":
      return RE_DATA_ISO.test(s) || RE_DATA_BR.test(s);
    case "select":
      return (fieldLocal10.options ?? []).some((o) => normalizeLocal(o) === normalizeLocal(s));
    case "cpf":
      return isValidCpf(s);
    case "text":
      return true;
    default:
      return false;
  }
}


const WORDS_FUNCTIONAL = new Set([
  "a", "o", "as", "os", "um", "uma", "uns", "umas",
  "de", "da", "do", "das", "dos", "em", "no", "na", "nos", "nas",
  "e", "eh", "que", "qual", "quais", "quando", "onde", "como", "porque",
  "me", "te", "seu", "sua", "você", "voce", "voce", "vc", "para", "pra",
  "por", "com", "sem", "ao", "aos", "à", "às", "é", "ser", "esta", "esse", "essa",
]);

function tokensOfContent(textLocal7: string): Set<string> {
  return new Set(tokens(textLocal7).filter((t) => t.length >= 3 && !WORDS_FUNCTIONAL.has(t)));
}


export function perguntaSaiuNosTextos(
  questionLocal: string,
  texts: readonly string[],
  threshold = 0.6,
): boolean {
  const targetLocal = tokensOfContent(questionLocal);
  if (targetLocal.size === 0) return false;
  for (const textLocal8 of texts) {
    const current = tokensOfContent(textLocal8);
    if (current.size === 0) continue;
    let inter = 0;
    for (const g of targetLocal) if (current.has(g)) inter += 1;
    if (inter / targetLocal.size >= threshold) return true;
  }
  return false;
}




function numbersOfText(textLocal9: string, opts: { comMil: boolean } = { comMil: true }): number[] {
  const n = normalizeLocal(textLocal9);
  const output: number[] = [];
  for (const m of n.matchAll(/(\d[\d.,]*)\s*(mil|k)?\b/g)) {
    let digitsLocal2 = m[1]!.replace(/[.,]$/, "");
    if (/,/.test(digitsLocal2)) digitsLocal2 = digitsLocal2.replace(/\./g, "").replace(",", ".");
    else digitsLocal2 = digitsLocal2.replace(/\.(?=\d{3}\b)/g, "");
    let valueLocal2 = Number(digitsLocal2);
    if (!Number.isFinite(valueLocal2)) continue;
    if ((m[2] ?? "") !== "") {

      if (!opts.comMil) continue;
      valueLocal2 *= 1000;
    }
    output.push(valueLocal2);
  }
  return output;
}

const MONTHS: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

function isoOf(yearLocal2: number, monthLocal2: number, dayLocal2: number): string | null {
  if (yearLocal2 < 100) yearLocal2 += Math.floor(new Date().getFullYear() / 100) * 100;
  if (!validData(yearLocal2, monthLocal2, dayLocal2)) return null;
  return `${String(yearLocal2).padStart(4, "0")}-${String(monthLocal2).padStart(2, "0")}-${String(dayLocal2).padStart(2, "0")}`;
}


export function datasDoTexto(textLocal10: string): string[] {
  const n = normalizeLocal(textLocal10);
  const outputLocal: string[] = [];
  for (const m of n.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) {
    const iso = isoOf(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) outputLocal.push(iso);
  }
  for (const m of n.matchAll(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})\b/g)) {
    const iso = isoOf(Number(m[3]), Number(m[2]), Number(m[1]));
    if (iso) outputLocal.push(iso);
  }
  for (const m of n.matchAll(/\b(\d{1,2})\s+de\s+([a-z]+)\s+(?:de\s+)?(\d{4})\b/g)) {
    const monthLocal3 = MONTHS[m[2]!];
    if (monthLocal3 === undefined) continue;
    const iso = isoOf(Number(m[3]), monthLocal3, Number(m[1]));
    if (iso) outputLocal.push(iso);
  }
  return outputLocal;
}

function isFieldOfYear(fieldLocal11: CampoPendenteParaCaptura): boolean {
  return /\bano\b/.test(contextOfField(fieldLocal11));
}

export function respostaTemLastro(
  fieldLocal12: CampoPendenteParaCaptura,
  valueLocal3: string,
  textLocal11: string,
  opts: { perguntaAtual: boolean },
): boolean {
  const v = valueLocal3.trim();
  const t = textLocal11.trim();
  if (v === "" || t === "") return false;
  const nt = normalizeLocal(t);
  switch (fieldLocal12.type) {
    case "select":
      return textoCitaAOpcao(t, v);
    case "number": {
      const targetLocal2 = Number(v.replace(/\s/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
      if (!Number.isFinite(targetLocal2)) return false;
      const yearLocal3 = isFieldOfYear(fieldLocal12);
      if (yearLocal3 && (!Number.isInteger(targetLocal2) || targetLocal2 < 1950 || targetLocal2 > 2100)) return false;
      return numbersOfText(t, { comMil: !yearLocal3 }).includes(targetLocal2);
    }
    case "cpf": {
      const digitsLocal3 = v.replace(/\D/g, "");
      return isValidCpf(digitsLocal3) && t.replace(/\D/g, "").includes(digitsLocal3);
    }
    case "date": {


      const targetLocal3 = datasDoTexto(v)[0];
      return targetLocal3 !== undefined && datasDoTexto(t).includes(targetLocal3);
    }
    case "text":
      return opts.perguntaAtual || nt.includes(normalizeLocal(v));
    case "boolean":
      return opts.perguntaAtual || containsContext(fieldLocal12, nt);
    default:
      return false;
  }
}

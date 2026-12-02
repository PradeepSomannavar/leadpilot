import { LIMITES_DO_MODELO, numerosDoCorpo } from "./limites-do-modelo";

export const IDIOMAS_DA_DEFINICAO: { codigo: string; rotulo: string }[] = [
  { codigo: "es", rotulo: "Spanish" },
  { codigo: "es_AR", rotulo: "Spanish (Argentina)" },
  { codigo: "es_MX", rotulo: "Spanish (Mexico)" },
  { codigo: "es_ES", rotulo: "Spanish (Spain)" },
  { codigo: "pt_BR", rotulo: "Portuguese (Brazil)" },
  { codigo: "pt_PT", rotulo: "Portuguese (Portugal)" },
  { codigo: "en", rotulo: "English" },
  { codigo: "en_US", rotulo: "English (US)" },
  { codigo: "en_GB", rotulo: "English (UK)" },
];

export function idiomaInicialDaDefinicao(locale: string | null | undefined): string {
  const code = (locale ?? "").trim().replace("-", "_");
  const codes = IDIOMAS_DA_DEFINICAO.map((i) => i.codigo);
  const base = code.split("_")[0]!.toLowerCase();
  return (
    codes.find((c) => c.toLowerCase() === code.toLowerCase()) ??
    codes.find((c) => c === base) ??
    "pt_BR"
  );
}

export const LIMITE_CORPO = LIMITES_DO_MODELO.corpo;
export const LIMITE_RODAPE = LIMITES_DO_MODELO.rodape;
export const LIMITE_BOTOES = 3;


export type TipoDeBotao = "quick_reply" | "url" | "phone_number";

export interface BotaoDaDefinicao {
  tipo: TipoDeBotao;
  texto: string;
  url?: string;
  telefone?: string;
}

type Raw = Record<string, unknown>;

const obj = (v: unknown): Raw | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 ? v : null;

export interface ConteudoDaDefinicao {
  header: { formato: string; texto: string | null; midiaUrl?: string | null } | null;
  body: string | null;
  footer: string | null;
  botoes: { tipo: string; texto: string; url?: string; telefone?: string }[];
  variaveis: number;
  exemplos?: string[];
}

export function lerConteudo(components: unknown): ConteudoDaDefinicao {
  const list = Array.isArray(components) ? components : [];
  const empty: ConteudoDaDefinicao = {
    header: null,
    body: null,
    footer: null,
    botoes: [],
    variaveis: 0,
  };

  for (const raw of list) {
    const c = obj(raw);
    if (!c) continue;
    const typeLocal = (str(c.type) ?? "").toUpperCase();

    if (typeLocal === "HEADER") {
      const handle = obj(c.example)?.header_handle;
      empty.header = {
        formato: (str(c.format) ?? "TEXT").toUpperCase(),
        texto: str(c.text),
        midiaUrl: Array.isArray(handle) ? str(handle[0]) : null,
      };
    } else if (typeLocal === "BODY") {
      empty.body = str(c.text);
      const samples = obj(c.example)?.body_text;
      const first = Array.isArray(samples) && Array.isArray(samples[0]) ? samples[0] : [];
      empty.exemplos = first.map((v: unknown) => (typeof v === "string" ? v : ""));
    } else if (typeLocal === "FOOTER") {
      empty.footer = str(c.text);
    } else if (typeLocal === "BUTTONS") {
      const bts = Array.isArray(c.buttons) ? c.buttons : [];
      for (const b of bts) {
        const o = obj(b);
        if (!o) continue;
        empty.botoes.push({
          tipo: (str(o.type) ?? "").toUpperCase(),
          texto: str(o.text) ?? "",
          ...(str(o.url) ? { url: str(o.url)! } : {}),
          ...(str(o.phone_number) ? { telefone: str(o.phone_number)! } : {}),
        });
      }
    }
  }

  empty.variaveis = contarVariaveis(empty.body ?? "");
  return empty;
}

export function contarVariaveis(textLocal: string): number {
  const numbers = numerosDoCorpo(textLocal);
  return numbers.length === 0 ? 0 : numbers[numbers.length - 1]!;
}

export function montarComponents(input: {
  body: string;
  footer?: string | null;
  exemplos: string[];
  cabecalho?: { texto?: string | null; midiaUrl?: string | null } | null;
  botoes?: BotaoDaDefinicao[];
}): unknown[] {
  const n = contarVariaveis(input.body);
  const components: unknown[] = [];

  const media = input.cabecalho?.midiaUrl?.trim();
  const titleText = input.cabecalho?.texto?.trim();
  if (media) {
    components.push({
      type: "HEADER",
      format: "IMAGE",
      example: { header_handle: [media] },
    });
  } else if (titleText) {
    const headerComponent: Raw = { type: "HEADER", format: "TEXT", text: titleText };
    const headerVariableCount = contarVariaveis(titleText);
    if (headerVariableCount > 0)
      headerComponent.example = { header_text: Array.from({ length: headerVariableCount }, () => "exemplo") };
    components.push(headerComponent);
  }

  const bodyLocal: Raw = { type: "BODY", text: input.body };
  if (n > 0) {
    const samplesLocal = Array.from({ length: n }, (_, i) => input.exemplos[i]?.trim() || "exemplo");
    bodyLocal.example = { body_text: [samplesLocal] };
  }
  components.push(bodyLocal);

  const footerLocal = input.footer?.trim();
  if (footerLocal) components.push({ type: "FOOTER", text: footerLocal });

  const buttonsLocal = (input.botoes ?? [])
    .filter((b) => b.texto.trim())
    .slice(0, LIMITE_BOTOES)
    .map((b) => {
      const base: Raw = { type: b.tipo.toUpperCase(), text: b.texto.trim() };
      if (b.tipo === "url") base.url = (b.url ?? "").trim();
      if (b.tipo === "phone_number") base.phone_number = (b.telefone ?? "").trim();
      return base;
    })
    .filter((b) => (b.type !== "URL" || b.url) && (b.type !== "PHONE_NUMBER" || b.phone_number));

  if (buttonsLocal.length > 0) components.push({ type: "BUTTONS", buttons: buttonsLocal });

  return components;
}

export function paraFormulario(c: ConteudoDaDefinicao): {
  cabecalho: string;
  midiaUrl: string;
  corpo: string;
  rodape: string;
  exemplos: string[];
  botoes: BotaoDaDefinicao[];
} {
  const types: Record<string, TipoDeBotao> = { QUICK_REPLY: "quick_reply", URL: "url", PHONE_NUMBER: "phone_number" };
  return {
    cabecalho: c.header?.formato === "TEXT" ? (c.header.texto ?? "") : "",
    midiaUrl: c.header && c.header.formato !== "TEXT" ? (c.header.midiaUrl ?? "") : "",
    corpo: c.body ?? "",
    rodape: c.footer ?? "",
    exemplos: c.exemplos ?? [],
    botoes: c.botoes
      .filter((b) => types[b.tipo])
      .map((b) => ({
        tipo: types[b.tipo]!,
        texto: b.texto,
        ...(b.url ? { url: b.url } : {}),
        ...(b.telefone ? { telefone: b.telefone } : {}),
      })),
  };
}

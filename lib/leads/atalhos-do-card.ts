


export const ESQUEMAS_DE_ATALHO = ["tel:", "https:", "http:"] as const;
export type EsquemaDeAtalho = (typeof ESQUEMAS_DE_ATALHO)[number];


export const ICONES_DE_ATALHO = [
  "telefone",
  "carrinho",
  "link",
  "boleto",
  "documento",
  "mapa",
  "email",
  "site",
] as const;
export type IconeDeAtalho = (typeof ICONES_DE_ATALHO)[number];


export const MAX_ATALHOS = 6;


export const MODOS_DE_DISCAGEM = ["completo", "sem_pais"] as const;
export type ModoDeDiscagem = (typeof MODOS_DE_DISCAGEM)[number];

export const TAMANHO_MAXIMO_DO_ROTULO = 40;

export const TAMANHO_MAXIMO_DO_MODELO = 2000;


const MINIMUM_OF_DIGITS_IN_PHONE = 8;


export interface AtalhoDoCard {
  rotulo: string;
  icone: IconeDeAtalho;
  url: string;

  discagem?: ModoDeDiscagem;
}


export interface OpcoesDoAtalho {
  discagem?: ModoDeDiscagem;
}


export interface AtalhoExibivel {
  rotulo: string;
  icone: IconeDeAtalho;
  href: string;

  externo: boolean;
}


export interface DadosDoAtalho {
  telefone?: string | null;
  nome?: string | null;
  email?: string | null;
  documento?: string | null;
  lead?: { id?: string | null; campos?: Record<string, unknown> | null } | null;
  contato?: { id?: string | null; campos?: Record<string, unknown> | null } | null;
}


const KEYS_OF_DOCUMENT = ["documento", "cpf", "cnpj"] as const;


const CONTROL = /[\u0000-\u001f\u007f]/;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}


export function esquemaDoModelo(raw: string | null | undefined): string | null {
  const found = /^([a-z][a-z0-9+.-]*):/i.exec(text(raw));
  const schema = found?.[1];
  return schema ? `${schema.toLowerCase()}:` : null;
}


function markerInDomain(tail: string): boolean {
  const authority = tail.replace(/^[/\\]+/, "").split(/[/?#\\]/, 1)[0] ?? "";
  return authority.includes("{{");
}

const MARKER = /\{\{\s*([^{}\s]+)\s*\}\}/g;


export function modeloAceito(raw: string | null | undefined): boolean {
  const template = text(raw);
  if (!template || template.length > TAMANHO_MAXIMO_DO_MODELO) return false;
  if (CONTROL.test(template)) return false;

  const schema = esquemaDoModelo(template);
  if (!schema || !(ESQUEMAS_DE_ATALHO as readonly string[]).includes(schema)) return false;

  const tail = template.slice(schema.length);
  if (tail.trim() === "") return false;
  if (schema === "http:" || schema === "https:") {
    if (!tail.startsWith("//")) return false;
    if (markerInDomain(tail)) return false;
  }

  return true;
}


export type RecusaDoModelo =
  | "vazio"
  | "longo"
  | "invisivel"
  | "sem_esquema"
  | "esquema_proibido"
  | "sem_destino"
  | "sem_barras"
  | "marcador_no_dominio";

export function motivoDaRecusaDoModelo(
  raw: string | null | undefined,
): RecusaDoModelo | null {
  const template = text(raw);
  if (!template) return "vazio";
  if (template.length > TAMANHO_MAXIMO_DO_MODELO) return "longo";
  if (CONTROL.test(template)) return "invisivel";
  const schema = esquemaDoModelo(template);
  if (!schema) return "sem_esquema";
  if (!(ESQUEMAS_DE_ATALHO as readonly string[]).includes(schema)) return "esquema_proibido";
  const tail = template.slice(schema.length);
  if (tail.trim() === "") return "sem_destino";
  if (schema === "http:" || schema === "https:") {
    if (!tail.startsWith("//")) return "sem_barras";
    if (markerInDomain(tail)) return "marcador_no_dominio";
  }
  return null;
}


export function marcadoresDoModelo(raw: string | null | undefined): string[] {
  const template = text(raw);
  const output: string[] = [];
  for (const found of template.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)) {
    const written = found[1];
    if (!written) continue;
    const key = written.toLowerCase();
    if (!output.includes(key)) output.push(key);
  }
  return output;
}


export function normalizarTelefoneParaTel(
  raw: string | null | undefined,
  mode: ModoDeDiscagem = "completo",
): string | null {
  const original = text(raw);
  if (!original) return null;
  const digits = original.replace(/\D/g, "");
  if (digits.length < MINIMUM_OF_DIGITS_IN_PHONE) return null;
  const withoutCountry = mode === "sem_pais";
  const target = withoutCountry ? withoutCountryCode(digits) : digits;
  if (target.length < MINIMUM_OF_DIGITS_IN_PHONE) return null;

  return !withoutCountry && original.startsWith("+") ? `+${target}` : target;
}


function withoutCountryCode(digits: string): string {
  if (!digits.startsWith("55")) return digits;
  if (digits.length !== 12 && digits.length !== 13) return digits;
  const areaCode = digits.slice(2, 4);
  if (!/^[1-9][0-9]$/.test(areaCode)) return digits;
  return digits.slice(2);
}

function fieldOf(
  fields: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  const value = fields?.[key];
  if (typeof value === "string" && value.trim()) return value.trim();


  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function documentOfContact(data: DadosDoAtalho): string | null {
  const declared = text(data.documento);
  if (declared) return declared;
  for (const key of KEYS_OF_DOCUMENT) {
    const found =
      fieldOf(data.contato?.campos, key) ??
      fieldOf(data.lead?.campos, key);
    if (found) return found;
  }
  return null;
}


export function valorDoMarcador(
  key: string,
  data: DadosDoAtalho,
  options: OpcoesDoAtalho = {},
): string | null {
  const k = key.trim().toLowerCase();

  if (k === "telefone") return normalizarTelefoneParaTel(data.telefone, options.discagem);
  if (k === "nome") return text(data.nome) || null;
  if (k === "primeiro_nome") {
    const name = text(data.nome);
    return name ? (name.split(/\s+/)[0] ?? null) : null;
  }
  if (k === "email") {
    const email = text(data.email);


    return email.includes("@") ? email : null;
  }
  if (k === "documento") return documentOfContact(data);

  if (k === "lead.id") return text(data.lead?.id) || null;
  if (k === "contact.id" || k === "contato.id") return text(data.contato?.id) || null;

  if (k.startsWith("lead.")) return fieldOf(data.lead?.campos, k.slice("lead.".length));
  if (k.startsWith("contact.")) return fieldOf(data.contato?.campos, k.slice("contact.".length));
  if (k.startsWith("contato.")) return fieldOf(data.contato?.campos, k.slice("contato.".length));

  return fieldOf(data.lead?.campos, k) ?? fieldOf(data.contato?.campos, k);
}


function fill(
  tail: string,
  data: DadosDoAtalho,
  encode: boolean,
  options: OpcoesDoAtalho = {},
): string | null {
  let missing = false;
  const output = tail.replace(MARKER, (_literal, raw: string) => {
    const value = valorDoMarcador(raw, data, options);
    if (value === null) {
      missing = true;
      return "";
    }
    return encode ? encodeURIComponent(value) : value;
  });
  return missing ? null : output;
}


export function montarHref(
  template: string | null | undefined,
  data: DadosDoAtalho,
  options: OpcoesDoAtalho = {},
): string | null {
  if (!modeloAceito(template)) return null;
  const whole = text(template);
  const schema = esquemaDoModelo(whole);
  if (!schema) return null;
  const tail = whole.slice(schema.length);

  let href: string;
  if (schema === "tel:") {
    const raw = fill(tail, data, false, options);
    if (raw === null) return null;
    const phone = normalizarTelefoneParaTel(raw, options.discagem);
    if (!phone) return null;
    href = `tel:${phone}`;
  } else {
    const raw = fill(tail, data, true, options);
    if (raw === null) return null;
    href = `${schema}${raw}`;
  }


  if (!modeloAceito(href)) return null;

  if (schema !== "tel:") {


    try {
      const url = new URL(href);
      if (!url.hostname.includes(".")) return null;


      const ofTemplate = new URL(`${schema}${tail.replace(MARKER, "x")}`);
      if (url.host !== ofTemplate.host) return null;
    } catch {
      return null;
    }
  }
  return href;
}


export function atalhosParaExibir(
  shortcuts: unknown,
  data: DadosDoAtalho,
): AtalhoExibivel[] {
  const list = Array.isArray(shortcuts) ? shortcuts : [];
  const output: AtalhoExibivel[] = [];
  for (const item of list.slice(0, MAX_ATALHOS)) {
    const shortcut = lerAtalho(item);
    if (!shortcut) continue;
    const href = montarHref(shortcut.url, data, { discagem: shortcut.discagem });
    if (!href) continue;
    output.push({
      rotulo: shortcut.rotulo,
      icone: shortcut.icone,
      href,
      externo: !href.startsWith("tel:"),
    });
  }
  return output;
}


export function lerAtalho(item: unknown): AtalhoDoCard | null {
  if (!item || typeof item !== "object") return null;
  const raw = item as { rotulo?: unknown; icone?: unknown; url?: unknown; discagem?: unknown };
  const label = text(raw.rotulo);
  const url = text(raw.url);
  if (!label || label.length > TAMANHO_MAXIMO_DO_ROTULO) return null;
  if (!(ICONES_DE_ATALHO as readonly string[]).includes(String(raw.icone))) return null;
  if (!url) return null;
  const shortcut: AtalhoDoCard = { rotulo: label, icone: raw.icone as IconeDeAtalho, url };


  if ((MODOS_DE_DISCAGEM as readonly string[]).includes(String(raw.discagem))) {
    shortcut.discagem = raw.discagem as ModoDeDiscagem;
  }
  return shortcut;
}


export function atalhosDoFunil(settings: unknown): AtalhoDoCard[] {
  const raw = (settings as { atalhos?: unknown } | null | undefined)?.atalhos;
  if (!Array.isArray(raw)) return [];
  const output: AtalhoDoCard[] = [];
  for (const item of raw.slice(0, MAX_ATALHOS)) {
    const shortcut = lerAtalho(item);
    if (shortcut) output.push(shortcut);
  }
  return output;
}

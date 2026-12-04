import { valorComRotulo } from "@/lib/automation/campos-do-render";
import { COLUNAS_DE_CPF_DO_CONTATO, resolveField } from "@/lib/automation/conditions";
import { opcoesDoRender } from "@/lib/automation/opcoes-do-render";
import { horaNoFuso } from "@/lib/campanhas/relogio";
import { nomeDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";
import { formatarValorComModificadorDeData } from "@/lib/i18n/data-na-mensagem";
import { MODIFICADOR_DA_VARIAVEL } from "@/lib/texto/modificador-da-variavel";
import { RESERVA_DA_VARIAVEL } from "@/lib/texto/reserva-da-variavel";

import { variavelDoCatalogo, type Resolvedor } from "./catalogo";

export const MARCACAO_DE_VARIAVEL = new RegExp(
  String.raw`\{\{\s*([\w.]+)\s*${RESERVA_DA_VARIAVEL}${MODIFICADOR_DA_VARIAVEL}\}\}`,
  "g",
);

export function marcacoesNoTexto(text: string): string[] {
  return [...text.matchAll(MARCACAO_DE_VARIAVEL)].map((m) => (m[1] ?? "").toLowerCase());
}

export type QuandoVazio = "vazio" | "literal" | "remover" | "pular";

export interface InstanteDoEnvio {
  instante: Date;
  fuso: string;
}

export interface OpcoesDaResolucao {
  fonte: Resolvedor;
  quandoVazio?: QuandoVazio;
  agora?: InstanteDoEnvio;
  formatarValor?: (value: string) => string;
  blindarValores?: boolean;
  desblindarValores?: boolean;
}

export interface ResultadoDaResolucao {
  texto: string;
  vazias: string[];
  desconhecidas: string[];
  pular: boolean;
}

interface Read {
  valor: string | null;
  conhecida: boolean;
  pendente?: boolean;
  bloqueada?: boolean;
}

export interface ContextoDeVariaveis extends Record<string, unknown> {
  nome?: string | null;
  telefone?: string | null;
  email?: string | null;
  saudacao?: string | null;
  contact?: ContatoNomeavel | null;
  lead?: Record<string, unknown> | null;
  camposDoNegocio?: Record<string, unknown> | null;
  camposDoContato?: Record<string, unknown> | null;
}

const ALIASES: Readonly<Record<string, string>> = {
  nome: "contact.name",
  primeiro_nome: "contact.name",
  telefone: "contact.phone_number",
  email: "contact.email",
};

const ONLY_OF_TEAM: ReadonlySet<string> = new Set([
  "contact.address_book_name",
  ...COLUNAS_DE_CPF_DO_CONTATO,
]);

const KEYS_OF_PROTOTYPE: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export const CHAVE_BLINDADA = "{\u2060";

export const ABERTURA_DE_BLOCO = /\{\{#\s*([\w.]+)\s*\}\}/;

const BLOCK_REMOVED = "\u0000";

export function saudacaoDaHora(now: Date, timezone: string): string {
  const time = horaNoFuso(now, timezone);
  if (time < 12) return "Good morning";
  if (time < 18) return "Good afternoon";
  return "Good evening";
}

export function resolverVariaveis(
  textLocal: string,
  context: ContextoDeVariaveis,
  options: OpcoesDaResolucao,
): ResultadoDaResolucao {
  const whenEmpty = options.quandoVazio ?? "literal";
  const emptyItems = new Set<string>();
  const unknownItems = new Set<string>();
  let output = "";
  let cursor = 0;
  let removed = false;

  const body = resolveBlocks(textLocal, context, options);

  for (const brand of body.matchAll(MARCACAO_DE_VARIAVEL)) {
    const start = brand.index ?? cursor;
    output += body.slice(cursor, start);
    cursor = start + brand[0].length;

    const rawLocal = brand[1] ?? "";
    const reservation = brand[2];
    const modifier = brand[3];
    const read = readLocal(rawLocal, context, options);

    if (read.pendente) {
      output += brand[0];
      continue;
    }

    if (read.valor !== null) {
      output += prepareValue(withModifier(read.valor, modifier, context), options);
      continue;
    }

    const reservationValid =
      !read.bloqueada &&
      (read.conhecida || whenEmpty === "vazio" || whenEmpty === "remover");
    if (reservation !== undefined && reservationValid) {
      output += reservation;
      continue;
    }

    const key = rawLocal.toLowerCase();
    if (!read.conhecida) unknownItems.add(rawLocal);
    else emptyItems.add(key);

    switch (whenEmpty) {
      case "vazio":
        break;
      case "remover":
        output = output.replace(/\s+$/, "");
        removed = true;
        break;
      case "literal":
      case "pular":
        output += brand[0];
        break;
    }
  }

  output += body.slice(cursor);
  if (removed) output = output.replace(/^\s+/, "");
  if (output.includes(BLOCK_REMOVED)) output = textWithoutRowOfBlockRemoved(output);
  if (options.desblindarValores) output = output.replaceAll(CHAVE_BLINDADA, "{");

  return {
    texto: output,
    vazias: [...emptyItems],
    desconhecidas: [...unknownItems],
    pular: whenEmpty === "pular" && emptyItems.size > 0,
  };
}

function prepareValue(valueLocal: string, optionsLocal: OpcoesDaResolucao): string {
  const formatted = optionsLocal.formatarValor ? optionsLocal.formatarValor(valueLocal) : valueLocal;
  return optionsLocal.blindarValores ? formatted.replaceAll("{", CHAVE_BLINDADA) : formatted;
}

function resolveBlocks(
  textLocal2: string,
  contextLocal: ContextoDeVariaveis,
  optionsLocal2: OpcoesDaResolucao,
): string {
  let outputLocal = textLocal2;
  for (let passes = 0; passes < 50; passes += 1) {
    const opens = ABERTURA_DE_BLOCO.exec(outputLocal);
    if (!opens || opens.index === undefined) return outputLocal;
    const name = opens[1] ?? "";
    if (name === "") return outputLocal;
    const afterOfOpening = opens.index + opens[0].length;
    const closes = new RegExp(String.raw`\{\{\/\s*${name}\s*\}\}`).exec(
      outputLocal.slice(afterOfOpening),
    );
    if (!closes || closes.index === undefined) return outputLocal;
    const core = outputLocal.slice(afterOfOpening, afterOfOpening + closes.index);
    const afterOfClosing = afterOfOpening + closes.index + closes[0].length;
    outputLocal =
      outputLocal.slice(0, opens.index) +
      (blockStays(name, contextLocal, optionsLocal2) ? core : BLOCK_REMOVED) +
      outputLocal.slice(afterOfClosing);
  }
  return outputLocal;
}

function blockStays(
  nameLocal: string,
  contextLocal2: ContextoDeVariaveis,
  optionsLocal3: OpcoesDaResolucao,
): boolean {
  const readLocal2 = readLocal(nameLocal, contextLocal2, optionsLocal3);
  if (readLocal2.pendente || readLocal2.valor !== null) return true;
  const policy = optionsLocal3.quandoVazio ?? "literal";
  return policy === "literal" || policy === "pular";
}

function textWithoutRowOfBlockRemoved(textLocal3: string): string {
  const rows = textLocal3.split(/\r?\n/);
  const retained: string[] = [];
  for (const row of rows) {
    if (row.includes(BLOCK_REMOVED) && row.replaceAll(BLOCK_REMOVED, "").trim() === "") {
      continue;
    }
    retained.push(row.replaceAll(BLOCK_REMOVED, ""));
  }
  return retained.join("\n");
}

function withModifier(
  valueLocal2: string,
  modifierLocal: string | undefined,
  contextLocal3: ContextoDeVariaveis,
): string {
  if (modifierLocal === undefined) return valueLocal2;
  return formatarValorComModificadorDeData(valueLocal2, modifierLocal, opcoesDoRender(contextLocal3));
}

function readLocal(rawLocal2: string, contextLocal4: ContextoDeVariaveis, optionsLocal4: OpcoesDaResolucao): Read {
  const nameLocal2 = rawLocal2.toLowerCase();
  const entry = variavelDoCatalogo(nameLocal2);
  const known = entry?.disponivelEm.includes(optionsLocal4.fonte) ?? false;

  if (!known) {
    if (optionsLocal4.fonte !== "automacao") return { valor: null, conhecida: false };
    const ofContext = textOfValue(resolveField(contextLocal4, nameLocal2));
    if (ofContext !== null) return { valor: ofContext, conhecida: false };
    return { valor: shortcutOfFieldOfDeal(contextLocal4, nameLocal2), conhecida: false };
  }

  switch (nameLocal2) {
    case "nome":
      return { valor: nameComplete(contextLocal4), conhecida: known };
    case "primeiro_nome": {
      const first = firstName(nameComplete(contextLocal4));
      return { valor: first, conhecida: known };
    }
    case "saudacao": {
      if (optionsLocal4.agora) {
        return { valor: saudacaoDaHora(optionsLocal4.agora.instante, optionsLocal4.agora.fuso), conhecida: known };
      }
      const ready = textNotEmpty(contextLocal4.saudacao);
      return ready !== null ? { valor: ready, conhecida: known } : { valor: null, conhecida: known, pendente: true };
    }
    case "telefone":
      return {
        valor:
          textNotEmpty(resolveField(contextLocal4, "contact.phone_number")) ??
          textNotEmpty(contextLocal4.telefone),
        conhecida: known,
      };
    case "email":
      return {
        valor:
          textNotEmpty(resolveField(contextLocal4, "contact.email")) ?? textNotEmpty(contextLocal4.email),
        conhecida: known,
      };
    default:
      return readPath(nameLocal2, contextLocal4, optionsLocal4.fonte, known);
  }
}

function readPath(
  nameLocal3: string,
  contextLocal5: ContextoDeVariaveis,
  source: Resolvedor,
  knownLocal: boolean,
): Read {
  if (ONLY_OF_TEAM.has(nameLocal3)) return { valor: null, conhecida: knownLocal, bloqueada: true };

  const root = nameLocal3.slice(0, nameLocal3.indexOf("."));
  if (root === "lead") {
    if (source === "automacao") {
      const valueLocal3 = resolveField(contextLocal5, nameLocal3);
      const keyLocal = chaveDoCampoPersonalizado(nameLocal3);
      const readable = keyLocal === null ? valueLocal3 : valorComRotulo(contextLocal5, keyLocal, valueLocal3);
      return { valor: textOfValue(readable), conhecida: knownLocal };
    }
    return { valor: readMap(contextLocal5.camposDoNegocio ?? contextLocal5.lead, nameLocal3), conhecida: knownLocal };
  }
  if (root === "contato") {
    return { valor: readMap(contextLocal5.camposDoContato, nameLocal3), conhecida: knownLocal };
  }
  // contact.*
  const valueLocal4 = resolveField(contextLocal5, nameLocal3);
  const keyLocal2 = chaveDoCampoPersonalizado(nameLocal3);
  const readableLocal = keyLocal2 === null ? valueLocal4 : valorComRotulo(contextLocal5, keyLocal2, valueLocal4);
  return { valor: textOfValue(readableLocal), conhecida: knownLocal };
}

function nameOfFieldInMap(path: string): string {
  const after = path.slice(path.indexOf(".") + 1);
  return /^custom_fields\./i.test(after) ? after.slice("custom_fields.".length) : after;
}

function readMap(
  mapLocal: Record<string, unknown> | null | undefined,
  pathLocal: string,
): string | null {
  if (!mapLocal || typeof mapLocal !== "object") return null;
  const field = nameOfFieldInMap(pathLocal);
  if (field === "" || KEYS_OF_PROTOTYPE.has(field)) return null;
  const keyLocal3 = Object.hasOwn(mapLocal, field)
    ? field
    : Object.hasOwn(mapLocal, field.toLowerCase())
      ? field.toLowerCase()
      : null;
  if (keyLocal3 === null) return null;
  const textLocal4 = textOfField(mapLocal[keyLocal3]);
  return textLocal4.trim() === "" ? null : textLocal4;
}

function textOfField(valueLocal5: unknown): string {
  if (valueLocal5 === null || valueLocal5 === undefined) return "";
  if (Array.isArray(valueLocal5)) {
    return valueLocal5
      .filter((v) => v !== null && v !== undefined && typeof v !== "object")
      .map((v) => String(v))
      .join(", ");
  }
  if (typeof valueLocal5 === "object") return "";
  return String(valueLocal5);
}

function textOfValue(valueLocal6: unknown): string | null {
  if (valueLocal6 === undefined || valueLocal6 === null) return null;
  const textLocal5 = String(valueLocal6);
  return textLocal5.trim() === "" ? null : textLocal5;
}

function nameComplete(contextLocal6: ContextoDeVariaveis): string | null {
  return nomeDoContato(contextLocal6.contact) ?? textNotEmpty(contextLocal6.nome);
}

function firstName(nameLocal4: string | null): string | null {
  if (nameLocal4 === null) return null;
  const firstLocal = nameLocal4.trim().split(/\s+/)[0] ?? "";
  return firstLocal === "" ? null : firstLocal;
}

function textNotEmpty(valueLocal7: unknown): string | null {
  if (typeof valueLocal7 !== "string") return null;
  const textLocal6 = valueLocal7.trim();
  return textLocal6 === "" ? null : textLocal6;
}

function shortcutOfFieldOfDeal(
  contextLocal7: ContextoDeVariaveis,
  nameLocal5: string,
): string | null {
  if (nameLocal5.includes(".") || ALIASES[nameLocal5] !== undefined) return null;
  const fields = (contextLocal7.lead as { custom_fields?: unknown } | null | undefined)?.custom_fields;
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return null;
  if (!Object.hasOwn(fields, nameLocal5)) return null;
  const valueLocal8 = (fields as Record<string, unknown>)[nameLocal5];
  return textOfValue(valorComRotulo(contextLocal7, nameLocal5, valueLocal8));
}

export function chaveDoCampoPersonalizado(pathLocal2: string): string | null {
  if (!pathLocal2.includes(".")) return ALIASES[pathLocal2] === undefined ? pathLocal2 : null;
  const [rootLocal, middle, keyLocal4] = pathLocal2.split(".");
  if (!keyLocal4 || middle !== "custom_fields") return null;
  return rootLocal === "lead" || rootLocal === "contact" ? keyLocal4 : null;
}

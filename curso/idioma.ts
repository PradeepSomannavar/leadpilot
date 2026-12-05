import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { translate } from "../lib/i18n/dicionario";
import type { Alvo } from "./licao";

import { idiomaDaCaptura } from "./configuracao";
export { idiomaDaCaptura, pastaDaSaida, commitDaFoto, type IdiomaDaCaptura } from "./configuracao";
const root = path.dirname(new URL(import.meta.url).pathname);

function catalog(name: string): Record<string, string> {
  const file = path.join(root, name);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, string>)
    : {};
}
const targetsEs = catalog("espanhol-alvos.json");
const dataEs = catalog("espanhol-demonstracao.json");

export function textoDaInterface(text: string): string {
  if (idiomaDaCaptura() === "pt-BR") return text;
  const fromScreen = translate(text);
  return fromScreen === text ? (dataEs[text] ?? text) : fromScreen;
}

export function textoDoAlvo(text: string, regex = false): string {
  if (idiomaDaCaptura() === "pt-BR") return text;
  if (targetsEs[text]) return targetsEs[text];
  if (!regex) return textoDaInterface(text);
  const start = text.startsWith("^") ? "^" : "";
  const end = text.endsWith("$") ? "$" : "";
  const middle = text.slice(start.length, end ? -1 : undefined);
  const translated = textoDaInterface(middle);
  return translated === middle
    ? text
    : start + translated.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + end;
}

function demoSegment(text: string): string {
  const direct = textoDoAlvo(text);
  if (
    direct !== text ||
    idiomaDaCaptura() === "pt-BR" ||
    Object.hasOwn(dataEs, text) ||
    text.length < 8
  )
    return direct;
  const found = [
    ...new Set(
      Object.entries(dataEs)
        .filter(([pt]) => pt.includes(text))
        .map(([, es]) => es),
    ),
  ];
  return found.length === 1 ? found[0]! : direct;
}

export function seletorNoIdioma(css: string): string {
  if (idiomaDaCaptura() === "pt-BR") return css;
  return css
    .replace(
      /(:text-matches\(\s*)(["'])(.*?)\2/g,
      (_, before: string, quotes: string, text: string) =>
        before + quotes + textoDoAlvo(text, true) + quotes,
    )
    .replace(
      /(:(?:has-text|text-is|text)\(\s*)(["'])(.*?)\2(\s*\))/g,
      (_, before: string, quotes: string, text: string, after: string) =>
        before + quotes + demoSegment(text) + quotes + after,
    )
    .replace(
      /(\[(?:aria-label|title|placeholder)(?:[~|^$*])?=)(["'])(.*?)\2\]/g,
      (_, before: string, quotes: string, text: string) =>
        before + quotes + textoDoAlvo(text) + quotes + "]",
    );
}

export function alvoNoIdioma<T extends Alvo>(target: T): T {
  if (target.literal) {
    return { ...target, ...(target.dentro ? { dentro: alvoNoIdioma(target.dentro) } : {}) };
  }
  return {
    ...target,
    ...(target.nome !== undefined ? { nome: textoDoAlvo(target.nome, target.regex) } : {}),
    ...(target.texto !== undefined ? { texto: textoDoAlvo(target.texto, target.regex) } : {}),
    ...(target.rotulo !== undefined ? { rotulo: textoDoAlvo(target.rotulo) } : {}),
    ...(target.placeholder !== undefined ? { placeholder: textoDoAlvo(target.placeholder) } : {}),
    ...(target.css !== undefined ? { css: seletorNoIdioma(target.css) } : {}),
    ...(target.dentro ? { dentro: alvoNoIdioma(target.dentro) } : {}),
  };
}

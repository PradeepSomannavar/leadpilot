import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { translate } from "../lib/i18n/dicionario";
import type { Target } from "./licao";

import { captureLanguage } from "./configuracao";
export { captureLanguage, outputDirectory, screenshotCommit, type CaptureLanguage } from "./configuracao";
const root = path.dirname(new URL(import.meta.url).pathname);

function catalog(name: string): Record<string, string> {
  const file = path.join(root, name);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, string>)
    : {};
}
const targetsEs = catalog("espanhol-alvos.json");
const dataEs = catalog("espanhol-demonstracao.json");

export function interfaceText(text: string): string {
  if (captureLanguage() === "pt-BR") return text;
  const fromScreen = translate(text);
  return fromScreen === text ? (dataEs[text] ?? text) : fromScreen;
}

export function targetText(text: string, regex = false): string {
  if (captureLanguage() === "pt-BR") return text;
  if (targetsEs[text]) return targetsEs[text];
  if (!regex) return interfaceText(text);
  const start = text.startsWith("^") ? "^" : "";
  const end = text.endsWith("$") ? "$" : "";
  const middle = text.slice(start.length, end ? -1 : undefined);
  const translated = interfaceText(middle);
  return translated === middle
    ? text
    : start + translated.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + end;
}

function demoSegment(text: string): string {
  const direct = targetText(text);
  if (
    direct !== text ||
    captureLanguage() === "pt-BR" ||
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

export function localizedSelector(css: string): string {
  if (captureLanguage() === "pt-BR") return css;
  return css
    .replace(
      /(:text-matches\(\s*)(["'])(.*?)\2/g,
      (_, before: string, quotes: string, text: string) =>
        before + quotes + targetText(text, true) + quotes,
    )
    .replace(
      /(:(?:has-text|text-is|text)\(\s*)(["'])(.*?)\2(\s*\))/g,
      (_, before: string, quotes: string, text: string, after: string) =>
        before + quotes + demoSegment(text) + quotes + after,
    )
    .replace(
      /(\[(?:aria-label|title|placeholder)(?:[~|^$*])?=)(["'])(.*?)\2\]/g,
      (_, before: string, quotes: string, text: string) =>
        before + quotes + targetText(text) + quotes + "]",
    );
}

export function localizedTarget<T extends Target>(target: T): T {
  if (target.literal) {
    return { ...target, ...(target.dentro ? { dentro: localizedTarget(target.dentro) } : {}) };
  }
  return {
    ...target,
    ...(target.nome !== undefined ? { nome: targetText(target.nome, target.regex) } : {}),
    ...(target.texto !== undefined ? { texto: targetText(target.texto, target.regex) } : {}),
    ...(target.rotulo !== undefined ? { rotulo: targetText(target.rotulo) } : {}),
    ...(target.placeholder !== undefined ? { placeholder: targetText(target.placeholder) } : {}),
    ...(target.css !== undefined ? { css: localizedSelector(target.css) } : {}),
    ...(target.dentro ? { dentro: localizedTarget(target.dentro) } : {}),
  };
}

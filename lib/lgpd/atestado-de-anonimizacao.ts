
import { createHash, createHmac } from "node:crypto";

import { tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { PAIS_PADRAO } from "@/lib/legal/perfil-do-pais";


export const VERSAO_DO_ATESTADO = "atestado-de-anonimizacao.v1";


const TYPES_OF_DELETION: readonly string[] = ["redact", "store_redact"];


export function exclusaoForaDoBrasil(requestType: string, codeOfCountry: string): boolean {
  return TYPES_OF_DELETION.includes(requestType) && codeOfCountry !== PAIS_PADRAO;
}


export function dataHoraNoFuso(iso: string, timezone: string): string {
  const options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  };
  const instant = new Date(iso);


  const tag = tagDeIdioma(IDIOMA_PADRAO);
  try {
    return `${new Intl.DateTimeFormat(tag, { ...options, timeZone: timezone }).format(instant)} (${timezone})`;
  } catch {
    return `${new Intl.DateTimeFormat(tag, { ...options, timeZone: "UTC" }).format(instant)} (UTC)`;
  }
}


export interface EvidenciaDaExecucao {

  executor: { user_id: string | null; nome: string; email: string | null; papel: string } | null;

  ip: string | null;

  em: string;
  origem: "aprovacao_manual" | "automatica";
}


export interface DadosDoAtestado {
  request_id: string;
  organization_id: string;

  organization_name: string;

  organization_document: string | null;

  organization_email: string | null;
  evidencia: EvidenciaDaExecucao;

  escopo: "contact" | "tenant";

  fuso: string;
}


export function linhaCanonica(d: DadosDoAtestado): string {
  return [
    VERSAO_DO_ATESTADO,
    d.request_id,
    d.organization_id,
    d.organization_name,
    d.organization_document ?? "-",
    d.escopo,
    d.evidencia.origem,
    d.evidencia.executor?.nome ?? "sistema",
    d.evidencia.executor?.email ?? "-",
    d.evidencia.executor?.papel ?? "-",
    d.evidencia.ip ?? "-",
    d.evidencia.em,
  ].join("|");
}

export type AlgoritmoDoCodigo = "hmac-sha256" | "sha256";

/** O código de autenticidade (HMAC-SHA256) e o algoritmo que de fato o produziu. */
export function codigoDeAutenticidade(
  d: DadosDoAtestado,
  key: string | null | undefined,
): { codigo: string; algoritmo: AlgoritmoDoCodigo } {
  const row = linhaCanonica(d);
  const secret = (key ?? "").trim();
  if (secret.length > 10) {
    return {
      codigo: createHmac("sha256", secret).update(row).digest("hex"),
      algoritmo: "hmac-sha256",
    };
  }
  return { codigo: createHash("sha256").update(row).digest("hex"), algoritmo: "sha256" };
}


export function codigoCurto(code: string): string {
  const clean = code.replace(/[^0-9a-f]/gi, "").toUpperCase().slice(0, 16);
  return (clean.match(/.{1,4}/g) ?? []).join("-");
}


export function textoDaDeclaracao(d: DadosDoAtestado): string {
  const scope =
    d.escopo === "tenant"
      ? "the personal data of all data subjects in this organization's base"
      : "the personal data of the data subject of this request";
  const executor = d.evidencia.executor
    ? `${d.evidencia.executor.nome}${d.evidencia.executor.email ? ` (${d.evidencia.executor.email})` : ""}`
    : "automatic system execution";
  const source = d.evidencia.ip ? `, from IP ${d.evidencia.ip}` : ", without an originating human act (automatic execution)";
  return [
    `We declare, as the controller, that in compliance with the deletion request filed under number ${d.request_id},`,
    `${scope} were ANONYMIZED in this organization's systems,`,
    `with the removal of identifiable fields, on ${dataHoraNoFuso(d.evidencia.em, d.fuso)}, by ${executor}${source}.`,
    "This document doesn't reproduce the data subject's name, document or contact — the link to the request is the reference number above.",
    "The record of this execution is kept in an immutable audit trail for demonstration, and this document is the proof",
    "the requester can keep. The authenticity code below ties this set of information to the record.",
  ].join(" ");
}


export function evidenciaDoPedido(
  executionStored: unknown,
  instantOfExecution: string,
): EvidenciaDaExecucao {
  const raw = executionStored as
    | { origem?: unknown; executor?: { user_id?: unknown; nome?: unknown; email?: unknown; papel?: unknown } | null; ip?: unknown; em?: unknown }
    | null
    | undefined;
  const executor = raw && typeof raw === "object" ? raw.executor : null;
  const name = executor && typeof executor.nome === "string" && executor.nome.trim() !== "" ? executor.nome : null;
  if (raw && typeof raw === "object" && raw.origem === "aprovacao_manual" && name) {
    return {
      executor: {
        user_id: typeof executor?.user_id === "string" ? executor.user_id : null,
        nome: name,
        email: typeof executor?.email === "string" ? executor.email : null,
        papel: typeof executor?.papel === "string" ? executor.papel : "administrador",
      },
      ip: typeof raw.ip === "string" ? raw.ip : null,
      em: typeof raw.em === "string" ? raw.em : instantOfExecution,
      origem: "aprovacao_manual",
    };
  }
  return { executor: null, ip: null, em: instantOfExecution, origem: "automatica" };
}

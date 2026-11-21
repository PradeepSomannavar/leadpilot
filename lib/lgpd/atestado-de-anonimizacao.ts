/** O ATESTADO DE ANONIMIZAÇÃO — o pedido do titular com prova de quem, quando e de onde. */
import { createHash, createHmac } from "node:crypto";

import { tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { PAIS_PADRAO } from "@/lib/legal/perfil-do-pais";

/** Versão do FORMATO. Entra na linha canônica: mudar o layout muda o código. */
export const VERSAO_DO_ATESTADO = "atestado-de-anonimizacao.v1";

/** Os tipos de pedido que APAGAM — os únicos que o worker de exclusão executa. */
const TIPOS_DE_EXCLUSAO: readonly string[] = ["redact", "store_redact"];

/**
 * A guarda do país (decisão de 2026-10-16): só o pedido de exclusão de uma
 * organização de FORA do Brasil avisa o titular e ganha atestado.
 */
export function exclusaoForaDoBrasil(requestType: string, codigoDoPais: string): boolean {
  return TIPOS_DE_EXCLUSAO.includes(requestType) && codigoDoPais !== PAIS_PADRAO;
}

/**
 * O instante do ato como o papel o imprime: data e hora LOCAIS, no fuso da
 * organização, com o fuso dito ao lado.
 */
export function dataHoraNoFuso(iso: string, fuso: string): string {
  const opcoes: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  };
  const instante = new Date(iso);
  // O documento é gerado no worker, sem leitor de interface: o idioma é o
  // padrão do produto, resolvido pela camada de data (nunca escrito à mão).
  const etiqueta = tagDeIdioma(IDIOMA_PADRAO);
  try {
    return `${new Intl.DateTimeFormat(etiqueta, { ...opcoes, timeZone: fuso }).format(instante)} (${fuso})`;
  } catch {
    return `${new Intl.DateTimeFormat(etiqueta, { ...opcoes, timeZone: "UTC" }).format(instante)} (UTC)`;
  }
}

/** Quem executou, de onde e quando — a evidência que o documento carrega. */
export interface EvidenciaDaExecucao {
  /**
   * O ato humano. `null` quando o pedido foi executado pelo sistema (webhook,
   * retomada do worker):
   */
  executor: { user_id: string | null; nome: string; email: string | null; papel: string } | null;
  /** IP do ato que executou. `null` = execução automática, sem ato humano. */
  ip: string | null;
  /** Instante ISO 8601 do ato de execução (não o do recebimento). */
  em: string;
  origem: "aprovacao_manual" | "automatica";
}

/** O que o documento declara — e o que ele NÃO declara. */
export interface DadosDoAtestado {
  request_id: string;
  organization_id: string;
  /** Razão social do CONTROLADOR (`organizations.legal_name`). */
  organization_name: string;
  /** CNPJ do controlador, inteiro (dado público de empresa). */
  organization_document: string | null;
  /** Contato do encarregado (`organizations.dpo_email`). */
  organization_email: string | null;
  evidencia: EvidenciaDaExecucao;
  /** Escopo do pedido: o titular, ou a loja inteira. */
  escopo: "contact" | "tenant";
  /** Fuso da organização (`organizations.timezone`), para data e hora locais. */
  fuso: string;
}

/** A linha canônica — o que o código assina. */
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
  chave: string | null | undefined,
): { codigo: string; algoritmo: AlgoritmoDoCodigo } {
  const linha = linhaCanonica(d);
  const segredo = (chave ?? "").trim();
  if (segredo.length > 10) {
    return {
      codigo: createHmac("sha256", segredo).update(linha).digest("hex"),
      algoritmo: "hmac-sha256",
    };
  }
  return { codigo: createHash("sha256").update(linha).digest("hex"), algoritmo: "sha256" };
}

/** O código como ele é CITADO no papel e ao telefone: 16 hex em quatro blocos. */
export function codigoCurto(codigo: string): string {
  const limpo = codigo.replace(/[^0-9a-f]/gi, "").toUpperCase().slice(0, 16);
  return (limpo.match(/.{1,4}/g) ?? []).join("-");
}

/** A DECLARAÇÃO — o parágrafo que o documento imprime. */
export function textoDaDeclaracao(d: DadosDoAtestado): string {
  const escopo =
    d.escopo === "tenant"
      ? "the personal data of all data subjects in this organization's base"
      : "the personal data of the data subject of this request";
  const executor = d.evidencia.executor
    ? `${d.evidencia.executor.nome}${d.evidencia.executor.email ? ` (${d.evidencia.executor.email})` : ""}`
    : "automatic system execution";
  const origem = d.evidencia.ip ? `, from IP ${d.evidencia.ip}` : ", without an originating human act (automatic execution)";
  return [
    `We declare, as the controller, that in compliance with the deletion request filed under number ${d.request_id},`,
    `${escopo} were ANONYMIZED in this organization's systems,`,
    `with the removal of identifiable fields, on ${dataHoraNoFuso(d.evidencia.em, d.fuso)}, by ${executor}${origem}.`,
    "This document doesn't reproduce the data subject's name, document or contact — the link to the request is the reference number above.",
    "The record of this execution is kept in an immutable audit trail for demonstration, and this document is the proof",
    "the requester can keep. The authenticity code below ties this set of information to the record.",
  ].join(" ");
}

/** A evidência de execução, como o pedido a guardou (`request_payload.execucao`). */
export function evidenciaDoPedido(
  execucaoGravada: unknown,
  instanteDaExecucao: string,
): EvidenciaDaExecucao {
  const bruto = execucaoGravada as
    | { origem?: unknown; executor?: { user_id?: unknown; nome?: unknown; email?: unknown; papel?: unknown } | null; ip?: unknown; em?: unknown }
    | null
    | undefined;
  const executante = bruto && typeof bruto === "object" ? bruto.executor : null;
  const nome = executante && typeof executante.nome === "string" && executante.nome.trim() !== "" ? executante.nome : null;
  if (bruto && typeof bruto === "object" && bruto.origem === "aprovacao_manual" && nome) {
    return {
      executor: {
        user_id: typeof executante?.user_id === "string" ? executante.user_id : null,
        nome,
        email: typeof executante?.email === "string" ? executante.email : null,
        papel: typeof executante?.papel === "string" ? executante.papel : "administrador",
      },
      ip: typeof bruto.ip === "string" ? bruto.ip : null,
      em: typeof bruto.em === "string" ? bruto.em : instanteDaExecucao,
      origem: "aprovacao_manual",
    };
  }
  return { executor: null, ip: null, em: instanteDaExecucao, origem: "automatica" };
}

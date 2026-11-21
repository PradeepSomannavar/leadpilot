/** O MODELO NEUTRO DE FORNECEDOR PARA REDES SOCIAIS — issue #1320. */
import type { ProviderDeMensagem } from "../types";
import { redeSocial, SOCIAL_PROVIDER, type PortaSocialId } from "./catalog";

/** O que uma porta precisa para ficar de pé — em vocabulário NEUTRO. */
export type ExigenciaDaPorta = "conta_autorizada" | "credencial_da_conta";

export interface PortaSocial {
  id: PortaSocialId;
  /**
   * Rótulo de TELA. Nunca nomeia fornecedor — é o que uma tela nova mostra no
   * lugar da cópia antiga ("Zernio"), que esta fatia preserva mas não estende.
   */
  rotulo: string;
  /**
   * O valor que esta porta grava em `channel_sessions.provider`, ou `null`
   * quando o CHECK do banco não tem valor para ela.
   */
  providerNoBanco: ProviderDeMensagem | null;
  /** O que a porta exige, na ordem em que a falta deve ser lida. */
  exige: readonly ExigenciaDaPorta[];
  /** Existe transporte para esta porta NESTE código? */
  implementada: boolean;
}

/**
 * A tabela das portas. `Record<PortaSocialId, …>` é de propósito: porta nova no
 * tipo sem linha aqui reprova em compilação, e é o compilador — não a revisão …
 */
export const PORTAS_SOCIAIS: Record<PortaSocialId, PortaSocial> = {
  /**
   * A conexão com a plataforma da própria rede. É a porta que o dono decidiu
   * preferir (o parceiro vira opcional), e a que ainda NÃO existe:
   */
  direta: {
    id: "direta",
    rotulo: "direct connection",
    providerNoBanco: null,
    exige: ["conta_autorizada", "credencial_da_conta"],
    implementada: false,
  },
  /** A conexão por parceiro homologado. É a que existe hoje, para todas as redes: */
  intermediada: {
    id: "intermediada",
    rotulo: "partner connection",
    providerNoBanco: SOCIAL_PROVIDER,
    exige: ["credencial_da_conta"],
    implementada: true,
  },
};

/** O que uma conexão TEM, em vocabulário neutro. */
export interface CredencialDaPorta {
  /** Identificador da CONTA nesta porta — o `sessionRef` da sessão. */
  conta: string | null;
  /** Token/chave que autentica o CRM perante a porta. */
  token: string | null;
}

/**
 * As portas por onde esta rede é alcançável, na ordem de PREFERÊNCIA declarada
 * no catálogo.
 */
export function portasDaRede(plataforma: string): readonly PortaSocial[] {
  const rede = redeSocial(plataforma);
  if (!rede) throw new Error(`rede_social_desconhecida: ${plataforma}`);
  const ids: readonly PortaSocialId[] = rede.portas;
  return ids.map((id) => PORTAS_SOCIAIS[id]);
}

/** A porta pedida — ou a preferida, quando ninguém pede uma. */
export function portaDaRede(plataforma: string, porta?: PortaSocialId): PortaSocial {
  const portas = portasDaRede(plataforma);
  if (!porta) return portas[0]!;
  const achada = portas.find((p) => p.id === porta);
  if (!achada) throw new Error(`porta_nao_declarada: ${plataforma}/${porta}`);
  return achada;
}

/**
 * A primeira porta desta rede que EXISTE neste código — `null` quando nenhuma
 * existe.
 */
export function portaDisponivel(plataforma: string): PortaSocial | null {
  return portasDaRede(plataforma).find((p) => p.implementada) ?? null;
}

/**
 * O que FALTA nesta porta, com a credencial que se tem. Vazio = a porta tem tudo
 * o que exige.
 */
export function exigenciasEmFalta(
  porta: PortaSocial,
  credencial: CredencialDaPorta | null,
): readonly ExigenciaDaPorta[] {
  const tem: Record<ExigenciaDaPorta, boolean> = {
    conta_autorizada: Boolean(credencial?.conta?.trim()),
    credencial_da_conta: Boolean(credencial?.token?.trim()),
  };
  return porta.exige.filter((exigencia) => !tem[exigencia]);
}

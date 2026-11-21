/** #3101 — a captação por webhook REUSA o card aberto do contato no funil. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { negocioAbertoDoContato, type NegocioAbertoNoFunil } from "@/lib/leads/negocio-aberto-do-contato";

/** O card que a captação passa a atualizar em vez de abrir outro. */
export type CardAbertoDaCaptacao = NegocioAbertoNoFunil;

export interface OpcoesDoReusoDaCaptacao {
  /** A opção da fonte (#3101). Desligada (o padrão da coluna) ⇒ não há reuso. */
  opcaoDaFonteLigada: boolean;
  organizationId: string;
  /** O contato CASADO por este envio — `null`/vazio ⇒ não há card a procurar. */
  contactId: string | null | undefined;
  /** O funil da fonte: é nele que o card novo nasceria. */
  pipelineId: string;
}

/** O card ABERTO do contato no funil da fonte, quando a opção está ligada. */
export async function cardAbertoQueACaptacaoReusa(
  admin: SupabaseClient,
  opcoes: OpcoesDoReusoDaCaptacao,
): Promise<CardAbertoDaCaptacao | null> {
  if (!opcoes.opcaoDaFonteLigada) return null;
  if (!opcoes.contactId) return null;
  return negocioAbertoDoContato(
    admin,
    opcoes.organizationId,
    opcoes.contactId,
    opcoes.pipelineId,
  );
}

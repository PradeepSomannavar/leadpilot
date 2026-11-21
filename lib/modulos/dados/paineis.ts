import "server-only";

import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { nomeDaTabela } from "./nome";

/** Quais módulos de dados mostram ficha NA tela de uma entidade do núcleo. */

export type EntidadeDoNucleo = "contato";

export interface PainelDeModulo {
  modulo: string;
  objeto: string;
}

interface ObjetoDeclarado {
  slug?: unknown;
  refs?: unknown;
}

function objetosDeDados(manifesto: unknown): ObjetoDeclarado[] {
  if (!manifesto || typeof manifesto !== "object") return [];
  const m = manifesto as Record<string, unknown>;
  if (m.profile !== "data") return [];
  const dados = m.data as { mode?: unknown; objetos?: unknown } | undefined;
  if (dados?.mode !== "declarado" || !Array.isArray(dados.objetos)) return [];
  return dados.objetos as ObjetoDeclarado[];
}

function declaraRefPara(objeto: ObjetoDeclarado, entidade: EntidadeDoNucleo): boolean {
  const refs = Array.isArray(objeto.refs) ? objeto.refs : [];
  return refs.some(
    (r) => typeof r === "object" && r !== null && (r as { entidade?: unknown }).entidade === entidade,
  );
}

/** O `orgId` RECORTA O QUE A TELA DE UMA EMPRESA MOSTRA. */
export async function paineisDaEntidade(
  entidade: EntidadeDoNucleo,
  orgId: string,
): Promise<PainelDeModulo[]> {
  const admin = createAdminClient();
  /**
   * ⚠️ A DICA `!artifact_id` NÃO É ENFEITE. `extension_installations` tem DUAS chaves
   * estrangeiras para `extension_artifacts` — `artifact_id` e `previous_artifact_id` —, e com …
   */
  const { data, error } = await admin
    .from("extension_installations")
    .select("publisher, name, extension_artifacts!artifact_id!inner(manifest)")
    .is("removed_at", null)
    .order("name", { ascending: true });
  if (error || !data) {
    /** FALHA FECHADA, MAS NUNCA MUDA. Devolver vazio é a regra (não-negociável 1: */
    if (error) {
      logger.warn("painéis de módulo: leitura recusada — a ficha segue sem painel", {
        entidade,
        codigo: error.code,
        detalhe: error.message,
      });
    }
    return [];
  }

  const candidatos: Array<PainelDeModulo & { tabela: string }> = [];
  for (const linha of data as unknown as {
    publisher: string;
    name: string;
    extension_artifacts: { manifest: unknown } | { manifest: unknown }[] | null;
  }[]) {
    const bruto = Array.isArray(linha.extension_artifacts)
      ? linha.extension_artifacts[0]
      : linha.extension_artifacts;
    for (const objeto of objetosDeDados(bruto?.manifest)) {
      if (typeof objeto.slug === "string" && declaraRefPara(objeto, entidade)) {
        candidatos.push({
          modulo: linha.name,
          objeto: objeto.slug,
          tabela: nomeDaTabela(linha.publisher, linha.name, objeto.slug),
        });
      }
    }
  }

  const paineis: PainelDeModulo[] = [];
  for (const candidato of candidatos) {
    const { count, error: erroDaContagem } = await admin
      .from(candidato.tabela)
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .limit(1);
    if (erroDaContagem) {
      // Falha fechada, e com rastro: sem painel, mas a razão fica no log. Tabela ausente aqui só
      // aconteceria num banco onde o compilador não rodou, e aí não há o que mostrar mesmo.
      logger.warn("painéis de módulo: contagem recusada — este módulo fica fora da ficha", {
        modulo: candidato.modulo,
        codigo: erroDaContagem.code,
        detalhe: erroDaContagem.message,
      });
      continue;
    }
    if ((count ?? 0) > 0) paineis.push({ modulo: candidato.modulo, objeto: candidato.objeto });
  }
  return paineis;
}

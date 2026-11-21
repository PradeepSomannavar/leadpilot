/**
 * Abre o acesso ao banco externo para uma leitura: carrega a conexão (com a
 * organização no filtro), revalida o destino contra a guarda de rede e devolve o …
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { moduloLigado } from "@/lib/instalacao/modulos";

import { carregarConexao, type MotivoSemConexao } from "./credenciais";
import type { Dialeto } from "./dialeto";
import { abrirDialeto } from "./drivers";
import { validarHostDeBanco } from "./guardas";
import type { ConexaoExterna } from "./types";

export type MotivoAcesso = MotivoSemConexao | "host_bloqueado" | "dns_falhou" | "modulo_desligado";

export type Acesso =
  | { ok: true; conexao: ConexaoExterna; dialeto: Dialeto }
  | { ok: false; motivo: MotivoAcesso };

export async function abrirAcesso(
  admin: SupabaseClient,
  organizationId: string,
  connectionId: string,
): Promise<Acesso> {
  // A porta de saída que o doc 37 manda fechar é ESTA: abrir conexão com o
  // banco de outro sistema.
  if (!(await moduloLigado(admin, "banco_externo"))) return { ok: false, motivo: "modulo_desligado" };

  const leitura = await carregarConexao(admin, organizationId, connectionId);
  if (!leitura.ok) return { ok: false, motivo: leitura.motivo };

  const alvo = await validarHostDeBanco(leitura.conexao.host);
  // "Bloqueado" e "não resolveu" são coisas diferentes para quem lê: a primeira
  // pede trocar o host, a segunda pode ser DNS indisponível agora.
  if (!alvo.ok) {
    return {
      ok: false,
      motivo: alvo.motivo === "dns_falhou" || alvo.motivo === "dns_vazio" ? "dns_falhou" : "host_bloqueado",
    };
  }

  return {
    ok: true,
    conexao: leitura.conexao,
    dialeto: abrirDialeto(leitura.conexao),
  };
}

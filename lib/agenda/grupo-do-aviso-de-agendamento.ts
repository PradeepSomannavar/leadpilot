/** O grupo escolhido no aviso de agendamento pertence à conexão que envia? */
import { listarGruposDoNumero, type DepsDeGrupos } from "@/lib/grupos/servico";

export type ConferenciaDoGrupo = "ok" | "fora_da_conexao" | "sem_resposta";

export async function confereGrupoDaConexao(
  deps: DepsDeGrupos,
  e: {
    organizationId: string;
    channelSessionId: string | null;
    grupo: string;
    grupoAtual: string | null;
    /** A conexão que enviava quando `grupoAtual` foi salvo. */
    conexaoAtual: string | null;
  },
): Promise<ConferenciaDoGrupo> {
  if (!e.channelSessionId) return "fora_da_conexao";
  if (e.grupo === e.grupoAtual && e.channelSessionId === e.conexaoAtual) return "ok";
  try {
    const grupos = await listarGruposDoNumero(deps, {
      organizationId: e.organizationId,
      channelSessionId: e.channelSessionId,
    });
    return grupos.some((g) => g.chatId === e.grupo && g.presente) ? "ok" : "fora_da_conexao";
  } catch {
    return "sem_resposta";
  }
}

/**
 * A recusa de uma capacidade, escrita para o MODELO — e, por tabela, para quem
 * vai ler a resposta dele.
 */
import { catalogEntry } from "@/lib/mcp/tools/catalog";

/** O que o modelo recebe quando uma capacidade é recusada por papel. */
export function recusaDeCapacidadeParaOModelo(toolName: string): string {
  const entrada = catalogEntry(toolName);
  const oQue = entrada?.rotulo ? `«${entrada.rotulo.toLowerCase()}»` : "that change";

  if (entrada?.apenasHumano) {
    return [
      `This action (${oQue}) is carried out by a PERSON on the team with manager access — you don't execute it.`,
      "It's not your fault or a lack of permission for whoever is talking to you:",
      "this is how the system was set up, and the capabilities screen states it.",
      "Explain it in one sentence, without mentioning internal system roles or terms like",
      '"agent", "manager", "role" or "permission", and offer for someone on the team to do it.',
      "If you've already found out something useful (for example, that the item doesn't exist yet), say it too.",
    ].join(" ");
  }

  return [
    `You can't carry out this action (${oQue}) right now.`,
    "This is a limitation of the system's configuration, not a problem with whoever is talking to you.",
    "Say you couldn't do it, without mentioning internal roles or terms like",
    '"agent", "manager", "role" or "permission", and point the person to whoever looks after the system.',
  ].join(" ");
}


import { catalogEntry } from "@/lib/mcp/tools/catalog";


export function capabilityRejectionForModel(toolName: string): string {
  const entry = catalogEntry(toolName);
  const what = entry?.rotulo ? `«${entry.rotulo.toLowerCase()}»` : "that change";

  if (entry?.apenasHumano) {
    return [
      `This action (${what}) is carried out by a PERSON on the team with management access — you don't execute it.`,
      "It's not your fault or a lack of permission for whoever is talking to you:",
      "this is how the system was set up, and the capabilities screen states it.",
      "Explain it in one sentence, without mentioning internal system roles or terms like",
      '"agent", "manager", "role" or "permission", and offer for someone on the team to do it.',
      "If you've already found out something useful (for example, that the item doesn't exist yet), say it too.",
    ].join(" ");
  }

  return [
    `You can't carry out this action (${what}) right now.`,
    "This is a limitation of the system's configuration, not a problem with whoever is talking to you.",
    "Say you couldn't do it, without mentioning internal roles or terms like",
    '"agent", "manager", "role" or "permission", and point the person to whoever looks after the system.',
  ].join(" ");
}

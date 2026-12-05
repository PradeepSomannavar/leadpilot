


export interface SummaryMessage {
  direction: string;
  body: string;
}


export const MESSAGES_IN_SUMMARY = 6;


export const SUMMARY_UTTERANCE_CAP = 160;


export const LAST_UTTERANCE_CAP = 70;


function label(direction: string): string {
  return direction === "inbound" ? "Client" : "Support";
}


function row(mensagem: SummaryMessage): string | null {
  const text = mensagem.body.replace(/\s+/g, " ").trim();
  if (text === "") return null;
  const cut =
    text.length > SUMMARY_UTTERANCE_CAP
      ? `${text.slice(0, SUMMARY_UTTERANCE_CAP - 1).trimEnd()}…`
      : text;
  return `${label(mensagem.direction)}: ${cut}`;
}


export function buildCaseSummary(
  messages: readonly SummaryMessage[],
  reason: string | null = null,
  limit: number = MESSAGES_IN_SUMMARY,
): string {
  const window = messages.slice(-Math.max(1, limit));
  const utterances = window.map(row).filter((l): l is string => l !== null);
  const reasonLocal = (reason ?? "").replace(/\s+/g, " ").trim();
  const lastOfCustomer = [...messages]
    .reverse()
    .find((m) => m.direction === "inbound" && m.body.replace(/\s+/g, " ").trim() !== "");
  const head: string[] = [];
  if (lastOfCustomer !== undefined) {
    const textLocal = lastOfCustomer.body.replace(/\s+/g, " ").trim();
    const cutLocal =
      textLocal.length > LAST_UTTERANCE_CAP
        ? `${textLocal.slice(0, LAST_UTTERANCE_CAP - 1).trimEnd()}…`
        : textLocal;
    head.push(`Customer's last message: ${cutLocal}`);
  }
  if (reasonLocal !== "") head.push(`Reason: ${reasonLocal}`);
  if (utterances.length === 0) return head.join("\n");
  return head.length === 0 ? utterances.join("\n") : `${head.join("\n")}\n\n${utterances.join("\n")}`;
}

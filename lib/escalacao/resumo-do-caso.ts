


export interface MensagemParaResumo {
  direction: string;
  body: string;
}


export const MENSAGENS_NO_RESUMO = 6;


export const TETO_DA_FALA_NO_RESUMO = 160;


export const TETO_DA_ULTIMA_FALA = 70;


function label(direction: string): string {
  return direction === "inbound" ? "Client" : "Support";
}


function row(mensagem: MensagemParaResumo): string | null {
  const text = mensagem.body.replace(/\s+/g, " ").trim();
  if (text === "") return null;
  const cut =
    text.length > TETO_DA_FALA_NO_RESUMO
      ? `${text.slice(0, TETO_DA_FALA_NO_RESUMO - 1).trimEnd()}…`
      : text;
  return `${label(mensagem.direction)}: ${cut}`;
}


export function montarResumoDoCaso(
  messages: readonly MensagemParaResumo[],
  reason: string | null = null,
  limit: number = MENSAGENS_NO_RESUMO,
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
      textLocal.length > TETO_DA_ULTIMA_FALA
        ? `${textLocal.slice(0, TETO_DA_ULTIMA_FALA - 1).trimEnd()}…`
        : textLocal;
    head.push(`Customer's last message: ${cutLocal}`);
  }
  if (reasonLocal !== "") head.push(`Reason: ${reasonLocal}`);
  if (utterances.length === 0) return head.join("\n");
  return head.length === 0 ? utterances.join("\n") : `${head.join("\n")}\n\n${utterances.join("\n")}`;
}

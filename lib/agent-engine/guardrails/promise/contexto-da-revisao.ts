/** Conversa informa pedido/perfil, nunca autoriza política da empresa. */
export interface ContextoDaRevisao {
  mensagens: ReadonlyArray<{ papel: "cliente" | "atendente"; texto: string }>;
  resumo: string | null;
  limitado: boolean;
  momento: string;
  fuso: string;
}


export function montarContextoDaRevisao(
  messages: readonly { direction: string; body: string }[],
  summary: string | null | undefined,
  moment: string,
  timezone: string,
): ContextoDaRevisao {


  let bounded = messages.length > 100;
  let remaining = 48000;
  const selectedItems: Array<{ papel: "cliente" | "atendente"; texto: string }> = [];
  for (const m of messages.slice(-100).reverse()) {
    if (m.direction !== "inbound" && m.direction !== "outbound") continue;
    if (!m.body.trim()) continue;
    const limit = remaining;
    if (limit < 200) { bounded = true; break; }
    let text = m.body;
    if (text.length > limit) {
      const start = Math.floor(limit * 0.75);
      text = text.slice(0, start) + "\n[…]\n" + text.slice(-(limit - start - 7));
      bounded = true;
    }
    remaining -= text.length;
    selectedItems.push({ papel: m.direction === "inbound" ? "cliente" : "atendente", texto: text });
  }
  const sum = summary?.trim() || null;
  if (sum && sum.length > 4000) bounded = true;
  return { mensagens: selectedItems.reverse(), resumo: sum?.slice(0, 4000) ?? null, limitado: bounded, momento: moment, fuso: timezone };
}

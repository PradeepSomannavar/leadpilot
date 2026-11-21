import type { Message } from "@/lib/types/messaging";

/** Uma reação desenhada como marca sobre o balão que ela aponta. */
export interface ReacaoNoBalao {
  emoji: string;
  direction: "inbound" | "outbound";
}

/** A REAÇÃO NÃO É BALÃO (#2797/#2815). */
export function separarReacoes(messages: Message[]): {
  falas: Message[];
  reacoesPorAlvo: Map<string, ReacaoNoBalao[]>;
} {
  const falas: Message[] = [];
  const ultimaPorAutor = new Map<string, { alvo: string; sentAt: number; reacao: ReacaoNoBalao }>();
  for (const m of messages) {
    if (m.type !== "reaction") {
      falas.push(m);
      continue;
    }
    const meta = m.metadata?.reaction as { emoji?: unknown; author?: unknown } | undefined;
    const emoji = typeof meta?.emoji === "string" ? meta.emoji : "";
    const alvo = m.reply_to_message_id;
    if (!emoji || !alvo) continue;
    const autor = typeof meta?.author === "string" ? meta.author : m.direction;
    const chave = `${alvo}\u0000${autor}`;
    const sentAt = new Date(m.sent_at).getTime();
    const anterior = ultimaPorAutor.get(chave);
    if (anterior && anterior.sentAt > sentAt) continue;
    ultimaPorAutor.set(chave, { alvo, sentAt, reacao: { emoji, direction: m.direction } });
  }
  const reacoesPorAlvo = new Map<string, ReacaoNoBalao[]>();
  for (const { alvo, reacao } of ultimaPorAutor.values()) {
    reacoesPorAlvo.set(alvo, [...(reacoesPorAlvo.get(alvo) ?? []), reacao]);
  }
  return { falas, reacoesPorAlvo };
}

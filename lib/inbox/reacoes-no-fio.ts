import type { Message } from "@/lib/types/messaging";


export interface BubbleReaction {
  emoji: string;
  direction: "inbound" | "outbound";
}


export function splitReactions(messages: Message[]): {
  falas: Message[];
  reacoesPorAlvo: Map<string, BubbleReaction[]>;
} {
  const utterances: Message[] = [];
  const lastByAuthor = new Map<string, { alvo: string; sentAt: number; reacao: BubbleReaction }>();
  for (const m of messages) {
    if (m.type !== "reaction") {
      utterances.push(m);
      continue;
    }
    const meta = m.metadata?.reaction as { emoji?: unknown; author?: unknown } | undefined;
    const emoji = typeof meta?.emoji === "string" ? meta.emoji : "";
    const target = m.reply_to_message_id;
    if (!emoji || !target) continue;
    const author = typeof meta?.author === "string" ? meta.author : m.direction;
    const key = `${target}\u0000${author}`;
    const sentAt = new Date(m.sent_at).getTime();
    const previous = lastByAuthor.get(key);
    if (previous && previous.sentAt > sentAt) continue;
    lastByAuthor.set(key, { alvo: target, sentAt, reacao: { emoji, direction: m.direction } });
  }
  const reactionsByTarget = new Map<string, BubbleReaction[]>();
  for (const { alvo: target, reacao: reaction } of lastByAuthor.values()) {
    reactionsByTarget.set(target, [...(reactionsByTarget.get(target) ?? []), reaction]);
  }
  return { falas: utterances, reacoesPorAlvo: reactionsByTarget };
}


import { groupSenderSchema, type GroupSender } from "@/lib/messaging/remetente-de-grupo";


export const MENTIONS_KEY = "mentions";


const MENTION_IN_TEXT = /@(\d{5,40})/g;


export function readGroupMentions(metadata: unknown): GroupSender[] {
  if (!metadata || typeof metadata !== "object") return [];
  const raw = (metadata as Record<string, unknown>)[MENTIONS_KEY];
  if (!Array.isArray(raw)) return [];
  const mentions: GroupSender[] = [];
  for (const item of raw) {
    const r = groupSenderSchema.safeParse(item);
    if (r.success) mentions.push(r.data);
  }
  return mentions;
}


export function textWithResolvedMentions(
  body: string | null,
  mentions: readonly GroupSender[],
): string | null {
  if (body === null || mentions.length === 0) return body;
  const nameByLid = new Map<string, string>();
  for (const m of mentions) {
    if (m.lid !== null && m.name !== null && m.name !== "") nameByLid.set(m.lid, m.name);
  }


  if (nameByLid.size === 0) return body;
  return body.replace(MENTION_IN_TEXT, (segment, lid: string) => {
    const name = nameByLid.get(lid);
    return name === undefined ? segment : `@${name}`;
  });
}

import { z } from "zod";

export const groupSenderSchema = z.strictObject({
  name: z.string().min(1).max(200).nullable(),
  phone: z.string().regex(/^\+\d{8,15}$/).nullable(),
  lid: z.string().regex(/^\d{5,40}$/).nullable(),
});

export type GroupSender = z.infer<typeof groupSenderSchema>;

export type LabelableSender = Pick<GroupSender, "name" | "phone"> | GroupSender;

export function readGroupSender(metadata: unknown): GroupSender | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = (metadata as Record<string, unknown>).group_sender;
  const r = groupSenderSchema.safeParse(raw);
  return r.success ? r.data : null;
}

export function senderLabel(r: LabelableSender): string {
  if (r.name && r.phone) return `${r.name} · ${r.phone}`;
  return r.name ?? r.phone ?? "Participante";
}

export const LOCAIS_DE_ATENDIMENTO: ReadonlyArray<{ valor: string; rotulo: string }> = [
  { valor: "in_person", rotulo: "In person" },
  { valor: "phone", rotulo: "Phone" },
  { valor: "whatsapp", rotulo: "WhatsApp" },
  { valor: "video_link", rotulo: "Video link" },
  { valor: "google_meet", rotulo: "Google Meet" },
];

export function rotuloDoLocal(
  kind: string | null | undefined,
  details?: string | null,
): string | undefined {
  if (!kind) return undefined;
  const base = LOCAIS_DE_ATENDIMENTO.find((l) => l.valor === kind)?.rotulo ?? kind;
  const extra = details?.trim();
  return extra ? `${base} · ${extra}` : base;
}

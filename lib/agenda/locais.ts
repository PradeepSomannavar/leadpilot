/**
 * COMO SE ATENDE — o vocabulário de `calendar_event_types.location_kind`, em
 * português, num lugar só.
 */
export const LOCAIS_DE_ATENDIMENTO: ReadonlyArray<{ valor: string; rotulo: string }> = [
  { valor: "in_person", rotulo: "In person" },
  { valor: "phone", rotulo: "Phone" },
  { valor: "whatsapp", rotulo: "WhatsApp" },
  { valor: "video_link", rotulo: "Video link" },
  { valor: "google_meet", rotulo: "Google Meet" },
];

/**
 * "Presencial · Consultório 3" — o rótulo e o detalhe que quem configurou
 * escreveu, quando há um.
 */
export function rotuloDoLocal(
  kind: string | null | undefined,
  detalhes?: string | null,
): string | undefined {
  if (!kind) return undefined;
  const base = LOCAIS_DE_ATENDIMENTO.find((l) => l.valor === kind)?.rotulo ?? kind;
  const extra = detalhes?.trim();
  return extra ? `${base} · ${extra}` : base;
}

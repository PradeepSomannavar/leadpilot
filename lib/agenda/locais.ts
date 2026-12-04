export const SERVICE_LOCATIONS: ReadonlyArray<{ valor: string; rotulo: string }> = [
  { valor: "in_person", rotulo: "In person" },
  { valor: "phone", rotulo: "Phone" },
  { valor: "whatsapp", rotulo: "WhatsApp" },
  { valor: "video_link", rotulo: "Video link" },
  { valor: "google_meet", rotulo: "Google Meet" },
];

export function locationLabel(
  kind: string | null | undefined,
  details?: string | null,
): string | undefined {
  if (!kind) return undefined;
  const base = SERVICE_LOCATIONS.find((l) => l.valor === kind)?.rotulo ?? kind;
  const extra = details?.trim();
  return extra ? `${base} · ${extra}` : base;
}

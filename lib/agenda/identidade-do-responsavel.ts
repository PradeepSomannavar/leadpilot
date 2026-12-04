import { sufixoDoMembro } from "@/lib/users/rotulo-do-atendente";

export function identityText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export type TranslateIdentity = (text: string) => string;
export interface CalendarIdentity {
  full_name: string | null;
  display_label: string;
}

export function ownerIdentity(
  id: string,
  user: { email?: unknown; user_metadata?: unknown } | null,
  unavailable: boolean,
  t: TranslateIdentity = (text) => text,
): CalendarIdentity {
  if (unavailable || !user) {
    return { full_name: null, display_label: `${t("Identity unavailable")} · ${sufixoDoMembro(id)}` };
  }
  const metadata = user.user_metadata;
  const name = identityText(
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>).full_name
      : null,
  );
  const email = identityText(user.email);
  return {
    full_name: name,
    display_label: name ?? email ?? `${t("No name or email")} · ${sufixoDoMembro(id)}`,
  };
}

export function ownerLabel(
  id: string,
  label: unknown,
  name: unknown,
  t: TranslateIdentity = (text) => text,
): string {
  return identityText(name) ?? identityText(label)
    ?? `${t("Identity unavailable")} · ${sufixoDoMembro(id)}`;
}

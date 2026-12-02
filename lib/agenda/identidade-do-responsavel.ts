import { sufixoDoMembro } from "@/lib/users/rotulo-do-atendente";

export function textoDeIdentidade(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export type TraduzirIdentidade = (text: string) => string;
export interface IdentidadeDaAgenda {
  full_name: string | null;
  display_label: string;
}

export function identidadeDoResponsavel(
  id: string,
  user: { email?: unknown; user_metadata?: unknown } | null,
  unavailable: boolean,
  t: TraduzirIdentidade = (text) => text,
): IdentidadeDaAgenda {
  if (unavailable || !user) {
    return { full_name: null, display_label: `${t("Identity unavailable")} · ${sufixoDoMembro(id)}` };
  }
  const metadata = user.user_metadata;
  const name = textoDeIdentidade(
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>).full_name
      : null,
  );
  const email = textoDeIdentidade(user.email);
  return {
    full_name: name,
    display_label: name ?? email ?? `${t("No name or email")} · ${sufixoDoMembro(id)}`,
  };
}

export function rotuloDoResponsavel(
  id: string,
  label: unknown,
  name: unknown,
  t: TraduzirIdentidade = (text) => text,
): string {
  return textoDeIdentidade(name) ?? textoDeIdentidade(label)
    ?? `${t("Identity unavailable")} · ${sufixoDoMembro(id)}`;
}

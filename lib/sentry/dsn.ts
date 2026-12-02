export const DEFAULT_SENTRY_DSN =
  "https://58fabf8ad54504863d404a3647ef3714@o4509908078559232.ingest.us.sentry.io/4509908083212288";

export function resolveSentryDsn(value: string | undefined | null): string | undefined {
  const v = (value ?? "").trim().toLowerCase() === "off" ? "off" : (value ?? "").trim();
  if (v === "off" || v === "false" || v === "0") return undefined;
  return v.length > 0 ? v : DEFAULT_SENTRY_DSN;
}

export function isCommunityDsn(dsn: string | undefined): boolean {
  return dsn === DEFAULT_SENTRY_DSN;
}

export const INTEGRACAO_DE_SESSAO = "BrowserSession";

export const INTEGRACAO_DE_TRACING = "BrowserTracing";

export function integracoesDoCliente<T extends { name: string }>(
  defaultOfSdk: readonly T[],
  toACommunity: boolean,
): T[] {
  if (!toACommunity) return [...defaultOfSdk];
  return defaultOfSdk.filter(
    (i) => i.name !== INTEGRACAO_DE_SESSAO && i.name !== INTEGRACAO_DE_TRACING,
  );
}

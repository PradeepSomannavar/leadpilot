"use client";

/**
 * WHERE CUSTOMER TEXT IS PROCESSED — the row answers a question the operator's
 * contract asks and the UI did not previously answer (#4519).
 */
import { useT } from "@/hooks/i18n/useT";
import { COUNTRY_NAME } from "@/lib/ai/pontos/provedores";

export interface ProviderWithCountry {
  /** Catalog code (`PaisDoProvedor`). Intentionally typed as `string`: */
  pais: string;
  /** Per-provider provenance; `null` = catalog declaration (see the header). */
  fonteDoPais: { url: string; consultadoEm: string } | null;
}

export type TextStatus = "declarado" | "operador" | "desconhecido" | "endereco_proprio";

/** ISO (`2026-11-12`) becomes `12/11/2026` without locale formatting: server and client renders must produce the same text. */
export function queryDate(iso: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return parts ? `${parts[3]}/${parts[2]}/${parts[1]}` : iso;
}

/** Country name, or `null` if the code is outside the vocabulary. */
export function countryName(country: string): string | null {
  return Object.prototype.hasOwnProperty.call(COUNTRY_NAME, country)
    ? COUNTRY_NAME[country as keyof typeof COUNTRY_NAME]
    : null;
}

/**
 * Order matters: a custom endpoint takes precedence over the catalog (the person who set the address
 * knows where it is; the catalog does not), and a value outside the vocabulary is never …
 */
export function textStatus(
  selectedProvider: ProviderWithCountry,
  customEndpoint: string | null,
): TextStatus {
  if (customEndpoint) return "endereco_proprio";
  if (selectedProvider.pais === "operador") return "operador";
  if (countryName(selectedProvider.pais)) return "declarado";
  return "desconhecido";
}

interface Props {
  provedor: ProviderWithCountry;
  /**
   * Custom address saved or selected here. When present, the operator controls the
   * destination: the row says so instead of repeating the country from the catalog.
   */
  enderecoProprio?: string | null;
  className?: string;
}

export function WhereTextIsProcessed({ provedor: selectedProvider, enderecoProprio: customEndpoint = null, className }: Props) {
  const t = useT();
  const situation = textStatus(selectedProvider, customEndpoint);
  const displayName = countryName(selectedProvider.pais);

  return (
    <p
      className={`text-xs text-muted-foreground${className ? ` ${className}` : ""}`}
      data-testid="onde-o-texto-e-processado"
      data-situacao={situation}
    >
      <span className="font-medium">{t("Where the text goes:")}</span>{" "}
      {situation === "declarado" && displayName ? (
        <>
          <span>{displayName}</span>
          {!selectedProvider.fonteDoPais && <span> {t("(provider headquarters)")}</span>}
          {selectedProvider.fonteDoPais && (
            <>
              {" · "}
              <a
                className="underline underline-offset-4"
                href={selectedProvider.fonteDoPais.url}
                target="_blank"
                rel="noreferrer"
              >
                {t("source: provider policy")}
              </a>
              <span>
                {", "}
                {t("checked on")} {queryDate(selectedProvider.fonteDoPais.consultadoEm)}
              </span>
            </>
          )}
        </>
      ) : situation === "operador" ? (
        <span>{t("On this server — nothing leaves the installation")}</span>
      ) : situation === "endereco_proprio" ? (
        <span>{t("Address set by you — the CRM doesn't know where it is")}</span>
      ) : (
        <span>{t("The provider doesn't declare the country; check its policy")}</span>
      )}
    </p>
  );
}

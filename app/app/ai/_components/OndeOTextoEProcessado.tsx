"use client";

/**
 * ONDE O TEXTO DO CLIENTE É PROCESSADO — a linha que responde a pergunta que o
 * contrato do operador faz e que a tela não respondia (#4519).
 */
import { useT } from "@/hooks/i18n/useT";
import { NOME_DO_PAIS } from "@/lib/ai/pontos/provedores";

export interface ProvedorComPais {
  /** Código do catálogo (`PaisDoProvedor`). Tipado como `string` de propósito: */
  pais: string;
  /** Proveniência por provedor; `null` = declaração do catálogo (ver o cabeçalho). */
  fonteDoPais: { url: string; consultadoEm: string } | null;
}

export type SituacaoDoTexto = "declarado" | "operador" | "desconhecido" | "endereco_proprio";

/** ISO (`2026-11-12`) vira `12/11/2026` sem passar por locale: o render do servidor e o do cliente precisam dar o mesmo texto. */
export function dataDaConsulta(iso: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return parts ? `${parts[3]}/${parts[2]}/${parts[1]}` : iso;
}

/** O nome do país, ou `null` quando o código não é do vocabulário. */
export function nomeDoPais(country: string): string | null {
  return Object.prototype.hasOwnProperty.call(NOME_DO_PAIS, country)
    ? NOME_DO_PAIS[country as keyof typeof NOME_DO_PAIS]
    : null;
}

/**
 * A ordem importa: endpoint próprio vence o catálogo (quem escolheu o endereço
 * sabe onde ele fica, o catálogo não), e valor fora do vocabulário nunca é …
 */
export function situacaoDoTexto(
  selectedProvider: ProvedorComPais,
  customEndpoint: string | null,
): SituacaoDoTexto {
  if (customEndpoint) return "endereco_proprio";
  if (selectedProvider.pais === "operador") return "operador";
  if (nomeDoPais(selectedProvider.pais)) return "declarado";
  return "desconhecido";
}

interface Props {
  provedor: ProvedorComPais;
  /**
   * Endereço próprio gravado/escolhido no ponto. Presente = o destino é do
   * operador: a linha diz isso em vez de repetir o país do catálogo.
   */
  enderecoProprio?: string | null;
  className?: string;
}

export function OndeOTextoEProcessado({ provedor: selectedProvider, enderecoProprio: customEndpoint = null, className }: Props) {
  const t = useT();
  const situation = situacaoDoTexto(selectedProvider, customEndpoint);
  const displayName = nomeDoPais(selectedProvider.pais);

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
                {t("checked on")} {dataDaConsulta(selectedProvider.fonteDoPais.consultadoEm)}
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

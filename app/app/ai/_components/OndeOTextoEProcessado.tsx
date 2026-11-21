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
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return partes ? `${partes[3]}/${partes[2]}/${partes[1]}` : iso;
}

/** O nome do país, ou `null` quando o código não é do vocabulário. */
export function nomeDoPais(pais: string): string | null {
  return Object.prototype.hasOwnProperty.call(NOME_DO_PAIS, pais)
    ? NOME_DO_PAIS[pais as keyof typeof NOME_DO_PAIS]
    : null;
}

/**
 * A ordem importa: endpoint próprio vence o catálogo (quem escolheu o endereço
 * sabe onde ele fica, o catálogo não), e valor fora do vocabulário nunca é …
 */
export function situacaoDoTexto(
  provedor: ProvedorComPais,
  enderecoProprio: string | null,
): SituacaoDoTexto {
  if (enderecoProprio) return "endereco_proprio";
  if (provedor.pais === "operador") return "operador";
  if (nomeDoPais(provedor.pais)) return "declarado";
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

export function OndeOTextoEProcessado({ provedor, enderecoProprio = null, className }: Props) {
  const t = useT();
  const situacao = situacaoDoTexto(provedor, enderecoProprio);
  const nome = nomeDoPais(provedor.pais);

  return (
    <p
      className={`text-xs text-muted-foreground${className ? ` ${className}` : ""}`}
      data-testid="onde-o-texto-e-processado"
      data-situacao={situacao}
    >
      <span className="font-medium">{t("Where the text goes:")}</span>{" "}
      {situacao === "declarado" && nome ? (
        <>
          <span>{nome}</span>
          {!provedor.fonteDoPais && <span> {t("(provider headquarters)")}</span>}
          {provedor.fonteDoPais && (
            <>
              {" · "}
              <a
                className="underline underline-offset-4"
                href={provedor.fonteDoPais.url}
                target="_blank"
                rel="noreferrer"
              >
                {t("source: provider policy")}
              </a>
              <span>
                {", "}
                {t("checked on")} {dataDaConsulta(provedor.fonteDoPais.consultadoEm)}
              </span>
            </>
          )}
        </>
      ) : situacao === "operador" ? (
        <span>{t("On this server — nothing leaves the installation")}</span>
      ) : situacao === "endereco_proprio" ? (
        <span>{t("Address set by you — the CRM doesn't know where it is")}</span>
      ) : (
        <span>{t("The provider doesn't declare the country; check its policy")}</span>
      )}
    </p>
  );
}

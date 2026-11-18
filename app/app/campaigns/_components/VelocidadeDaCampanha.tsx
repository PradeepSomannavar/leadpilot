"use client";

/**
 * A VELOCIDADE DA CAMPANHA (migrations 0711 e 0712): gradual, rápida ou
 * broadcast.
 *
 * Só o número oficial oferece a escolha — por QR, rajada é banimento, e a tela
 * diz isso em vez de esconder a opção sem explicar. Os números da frase saem do
 * despacho (`RAJADA` em `lib/campanhas/rajada.ts`), não de um texto solto que
 * envelhece quando alguém muda o ritmo.
 *
 * O broadcast só aparece quando o provedor do número o faz, e só pode ser
 * escolhido quando toda variável do modelo é texto fixo: o provedor manda o
 * mesmo valor a todos. Com variável por pessoa a opção fica à vista, travada,
 * com o motivo — a mesma regra que a rota cobra (`decidirVelocidade`).
 */
import { useT } from "@/hooks/i18n/useT";
import { RAJADA } from "@/lib/campanhas/rajada";

export type Velocidade = "gradual" | "rapida" | "transmissao";

/** Uma variável do modelo escolhido, com a origem que a campanha deu a ela. */
export interface VariavelParaOBroadcast {
  rotulo: string;
  /** `fixed` = texto fixo; o resto muda de pessoa para pessoa; `null` = sem origem ainda. */
  kind: string | null;
  valor: string | null;
}

/** As variáveis do modelo escolhido, cada uma com a origem que a campanha deu a ela. */
export function variaveisParaOBroadcast(
  modelo: { variaveis: Array<{ chave: string; rotulo: string }> } | null | undefined,
  fontes: Record<string, unknown> | null | undefined,
): VariavelParaOBroadcast[] {
  return (modelo?.variaveis ?? []).map((v) => {
    const fonte = (fontes ?? {})[v.chave] as { kind?: unknown; value?: unknown } | undefined;
    return {
      rotulo: v.rotulo,
      kind: typeof fonte?.kind === "string" ? fonte.kind : null,
      valor: typeof fonte?.value === "string" ? fonte.value : null,
    };
  });
}

/** As variáveis que impedem o broadcast: as que mudam de pessoa para pessoa. */
export function variaveisQueImpedemOBroadcast(variaveis: VariavelParaOBroadcast[]): VariavelParaOBroadcast[] {
  return variaveis.filter((v) => v.kind !== null && v.kind !== "fixed");
}

/** Mensagens por segundo da rajada, para a frase da tela. */
export const POR_SEGUNDO_NA_RAPIDA = Math.round(1000 / RAJADA.intervaloEntreIniciosMs);

/**
 * Quanto tempo a lista leva, em minutos inteiros (no mínimo 1): na rápida, o
 * que cabe em cada rodada de um minuto; na gradual, uma por minuto.
 */
export function minutosParaEnviar(pessoas: number, velocidade: Velocidade): number {
  if (pessoas <= 0) return 0;
  if (velocidade === "gradual") return pessoas;
  // O provedor recebe a lista numa chamada e manda em segundos (2 em 1 a 3 s,
  // medido em 16/10/2026); a primeira rodada do cron é o que mais pesa.
  if (velocidade === "transmissao") return 1;
  const porRodada = Math.floor(RAJADA.prazoMs / RAJADA.intervaloEntreIniciosMs);
  return Math.max(1, Math.ceil(pessoas / porRodada));
}

export function VelocidadeDaCampanha({
  valor,
  onChange,
  ehOficial,
  nome = "velocidade",
  desabilitado = false,
  transmissao,
}: {
  valor: Velocidade;
  onChange: (v: Velocidade) => void;
  ehOficial: boolean;
  nome?: string;
  desabilitado?: boolean;
  /** Presente quando o provedor do número faz broadcast, com as variáveis do modelo. */
  transmissao?: { variaveis: VariavelParaOBroadcast[] } | null;
}) {
  const t = useT();
  const impedem = transmissao ? variaveisQueImpedemOBroadcast(transmissao.variaveis) : [];
  const fixas = transmissao ? transmissao.variaveis.filter((v) => v.kind === "fixed") : [];
  if (!ehOficial) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="velocidade-so-gradual">
        {t("A QR number sends one message per minute: that's the protection against bans. Fast sending is for the official number.")}
      </p>
    );
  }
  const opcoes: Array<{ v: Velocidade; titulo: string; texto: string; travada?: boolean }> = [
    {
      v: "gradual",
      titulo: t("Gradual"),
      texto: t(
        "One message per minute. The safest for the number's quality: if the platform rejects the template, the campaign stops before reaching everyone.",
      ),
    },
    {
      v: "rapida",
      titulo: t("Fast"),
      texto: t(
        "All at once: about {n} per second (500 people in 2 to 3 minutes). Replies arrive together, and the agent handles a few at a time.",
      ).replace("{n}", String(POR_SEGUNDO_NA_RAPIDA)),
    },
    ...(transmissao
      ? [
          {
            v: "transmissao" as const,
            titulo: t("Broadcast"),
            texto: t(
              "The whole list goes to the provider in one call and goes out in seconds. You can also follow it in their broadcast dashboard, with each person's status. The text is the same for everyone.",
            ),
            travada: impedem.length > 0,
          },
        ]
      : []),
  ];
  return (
    <fieldset className="space-y-2" data-testid="velocidade-da-campanha" disabled={desabilitado}>
      <legend className="text-sm font-medium">{t("Sending speed")}</legend>
      <div className={`grid gap-2 ${opcoes.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {opcoes.map((o) => (
          <label
            key={o.v}
            className={`flex items-start gap-2 rounded-md border p-3 text-sm ${
              o.travada ? "cursor-not-allowed opacity-60" : "cursor-pointer"
            } ${valor === o.v ? "border-primary bg-primary/5" : "border-border"}`}
          >
            <input
              type="radio"
              name={nome}
              value={o.v}
              checked={valor === o.v}
              disabled={o.travada}
              onChange={() => onChange(o.v)}
              className="mt-1"
              aria-label={o.titulo}
            />
            <span className="space-y-1">
              <span className="block font-medium">{o.titulo}</span>
              <span className="block text-muted-foreground">{o.texto}</span>
            </span>
          </label>
        ))}
      </div>
      {transmissao && impedem.length > 0 && (
        <p className="text-sm text-warning-fg" data-testid="broadcast-travado">
          {t(
            "Broadcast unavailable with this template: it uses each person's data ({variaveis}), and broadcast sends the same text to everyone. Put fixed text in those variables or use fast sending.",
          ).replace("{variaveis}", impedem.map((v) => v.rotulo).join(", "))}
        </p>
      )}
      {valor === "transmissao" && impedem.length === 0 && fixas.length > 0 && (
        <p className="text-sm text-muted-foreground" data-testid="broadcast-texto-fixo">
          {t("In a broadcast, variables go out the same for everyone:")}{" "}
          {fixas.map((v) => `${v.rotulo} = «${v.valor ?? ""}»`).join(" · ")}
        </p>
      )}
      {valor === "transmissao" && (
        <>
          <p className="text-sm text-muted-foreground" data-testid="broadcast-teto">
            {t(
              "In a broadcast the time window applies, and the whole list has to fit within the number's daily cap (Connections › Sending protection): set it to the messaging tier the platform gave the number. If the list doesn't fit, the campaign pauses before sending — broadcast doesn't send in parts.",
            )}
          </p>
          <p className="text-sm text-muted-foreground" data-testid="broadcast-parar">
            {t(
              "Anyone who asks to stop while the provider delivers the list is left out of future campaigns, but the provider doesn't remove a person from the broadcast: to stop sending, you have to cancel the whole campaign.",
            )}
          </p>
        </>
      )}
    </fieldset>
  );
}

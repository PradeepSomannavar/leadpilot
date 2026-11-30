"use client";

/**
 * CAMPAIGN SPEED (migrations 0711 and 0712): gradual, fast or
 * broadcast.
 */
import { useT } from "@/hooks/i18n/useT";
import { RAJADA } from "@/lib/campanhas/rajada";

export type Velocidade = "gradual" | "rapida" | "transmissao";

/** A selected-template variable with the source assigned by the campaign. */
export interface VariavelParaOBroadcast {
  rotulo: string;
  /** `fixed` = fixed text; the rest varies by person; `null` = no source yet. */
  kind: string | null;
  valor: string | null;
}

/** The selected template's variables, each with the source assigned by the campaign. */
export function variaveisParaOBroadcast(
  template: { variaveis: Array<{ chave: string; rotulo: string }> } | null | undefined,
  sources: Record<string, unknown> | null | undefined,
): VariavelParaOBroadcast[] {
  return (template?.variaveis ?? []).map((v) => {
    const source = (sources ?? {})[v.chave] as { kind?: unknown; value?: unknown } | undefined;
    return {
      rotulo: v.rotulo,
      kind: typeof source?.kind === "string" ? source.kind : null,
      valor: typeof source?.value === "string" ? source.value : null,
    };
  });
}

/** Variables preventing broadcast: those that vary from person to person. */
export function variaveisQueImpedemOBroadcast(variables: VariavelParaOBroadcast[]): VariavelParaOBroadcast[] {
  return variables.filter((v) => v.kind !== null && v.kind !== "fixed");
}

/** Burst messages per second, for the screen's explanatory sentence. */
export const POR_SEGUNDO_NA_RAPIDA = Math.round(1000 / RAJADA.intervaloEntreIniciosMs);

/**
 * How long the list takes, in whole minutes (at least 1): in fast mode, what
 * fits in each one-minute round; in gradual mode, one per minute.
 */
export function minutosParaEnviar(people: number, speed: Velocidade): number {
  if (people <= 0) return 0;
  if (speed === "gradual") return people;
    // The provider receives the list in one call and sends in seconds (2 in 1 to 3 s,
    // measured on 16/10/2026); the cron's first round is the main contributor.
  if (speed === "transmissao") return 1;
  const perRound = Math.floor(RAJADA.prazoMs / RAJADA.intervaloEntreIniciosMs);
  return Math.max(1, Math.ceil(people / perRound));
}

export function VelocidadeDaCampanha({
  valor: value,
  onChange,
  ehOficial: isOfficial,
  nome: campaignName = "velocidade",
  desabilitado: disabled = false,
  transmissao: broadcast,
}: {
  valor: Velocidade;
  onChange: (v: Velocidade) => void;
  ehOficial: boolean;
  nome?: string;
  desabilitado?: boolean;
  /** Present when the number's provider supports broadcast, with the template variables. */
  transmissao?: { variaveis: VariavelParaOBroadcast[] } | null;
}) {
  const t = useT();
  const blockingVariables = broadcast ? variaveisQueImpedemOBroadcast(broadcast.variaveis) : [];
  const fixedVariables = broadcast ? broadcast.variaveis.filter((v) => v.kind === "fixed") : [];
  if (!isOfficial) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="velocidade-so-gradual">
        {t("A QR number sends one message per minute: that's the protection against bans. Fast sending is for the official number.")}
      </p>
    );
  }
  const options: Array<{ v: Velocidade; titulo: string; texto: string; travada?: boolean }> = [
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
    ...(broadcast
      ? [
          {
            v: "transmissao" as const,
            titulo: t("Broadcast"),
            texto: t(
              "The whole list goes to the provider in one call and goes out in seconds. You can also follow it in their broadcast dashboard, with each person's status. The text is the same for everyone.",
            ),
            travada: blockingVariables.length > 0,
          },
        ]
      : []),
  ];
  return (
    <fieldset className="space-y-2" data-testid="velocidade-da-campanha" disabled={disabled}>
      <legend className="text-sm font-medium">{t("Sending speed")}</legend>
      <div className={`grid gap-2 ${options.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {options.map((o) => (
          <label
            key={o.v}
            className={`flex items-start gap-2 rounded-md border p-3 text-sm ${
              o.travada ? "cursor-not-allowed opacity-60" : "cursor-pointer"
            } ${value === o.v ? "border-primary bg-primary/5" : "border-border"}`}
          >
            <input
              type="radio"
              name={campaignName}
              value={o.v}
              checked={value === o.v}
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
      {broadcast && blockingVariables.length > 0 && (
        <p className="text-sm text-warning-fg" data-testid="broadcast-travado">
          {t(
            "Broadcast unavailable with this template: it uses each person's data ({variaveis}), and broadcast sends the same text to everyone. Put fixed text in those variables or use fast sending.",
          ).replace("{variaveis}", blockingVariables.map((v) => v.rotulo).join(", "))}
        </p>
      )}
      {value === "transmissao" && blockingVariables.length === 0 && fixedVariables.length > 0 && (
        <p className="text-sm text-muted-foreground" data-testid="broadcast-texto-fixo">
          {t("In a broadcast, variables go out the same for everyone:")}{" "}
          {fixedVariables.map((v) => `${v.rotulo} = «${v.valor ?? ""}»`).join(" · ")}
        </p>
      )}
      {value === "transmissao" && (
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

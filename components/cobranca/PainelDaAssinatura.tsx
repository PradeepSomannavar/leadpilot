import { Card } from "@/components/ui/card";
import type { DadosDoPainel } from "@/lib/cobranca/painel";
import { formatadorDeData } from "@/lib/cobranca/fuso";
import { ROTULO_DO_ESTADO } from "@/lib/cobranca/rotulos";
import { traduzir } from "@/lib/i18n/dicionario";
import { formatCents } from "@/lib/money";
import type { Idioma } from "@/lib/i18n/idiomas";

export function PainelDaAssinatura({ dados: dataLocal, idioma: language }: { dados: DadosDoPainel; idioma: Idioma }) {
  const t = (text: string) => traduzir(text, language);
  const data = formatadorDeData(language, dataLocal.fuso, { dateStyle: "short" });
  const usd = new Intl.NumberFormat(language, { style: "currency", currency: "USD" });
  const ofLimit = (usedItems: string, limit: string | null) =>
    limit === null
      ? `${usedItems} · ${t("no limit")}`
      : t("{usados} of {limite}").replace("{usados}", usedItems).replace("{limite}", limit);
  const limitLocal = (n: number | null) => (n === null ? null : String(n));

  if (!dataLocal.assinatura || !dataLocal.plano) {
    return (
      <Card className="max-w-xl p-6">
        <h2 className="text-sm font-semibold">{t("Your plan")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Your company has no billing plan: it doesn't pay and has no limits.")}
        </p>
      </Card>
    );
  }

  const { assinatura: a, plano: p, uso: usage } = dataLocal;
  const day = (v: string | null) => (v ? data.format(new Date(v)) : "");
  const status = statusOfSubscription(a, t, day);

  return (
    <Card className="max-w-xl space-y-4 p-6">
      <div className="space-y-0.5">
        <h2 className="text-sm font-semibold">
          {t("Your plan")}: {p.nome}
        </h2>
        <p className="text-sm text-muted-foreground">
          {formatCents(p.preco_cents, p.moeda)} {p.intervalo === "mes" ? t("per month") : t("per year")}
        </p>
      </div>
      <p className="text-sm font-medium">{status}</p>
      {a.plano_agendado && (
        <p className="text-sm">
          {t("New plan starting")} {day(a.proximo_vencimento)}: {a.plano_agendado.nome}
        </p>
      )}
      {a.modo === "teste" && <p className="text-xs text-warning-fg">{t("Test mode: no payment here is real.")}</p>}
      {a.prazo_extra_ate && (
        <p className="text-sm">
          {t("Extension until")} {data.format(new Date(a.prazo_extra_ate))}
        </p>
      )}
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        <dt>{t("People")}</dt>
        <dd data-uso="assentos">{ofLimit(String(usage.assentos), limitLocal(p.max_assentos))}</dd>
        <dt>{t("Connected numbers")}</dt>
        <dd data-uso="canais">{ofLimit(String(usage.canais), limitLocal(p.max_canais))}</dd>
        <dt>{t("AI usage this month")}</dt>
        <dd data-uso="ia">
          {ofLimit(
            usd.format(dataLocal.gastoIaUsdCents / 100),
            p.teto_ia_usd_cents === null ? null : usd.format(p.teto_ia_usd_cents / 100),
          )}
        </dd>
      </dl>
    </Card>
  );
}

function statusOfSubscription(
  a: NonNullable<DadosDoPainel["assinatura"]>,
  t: (textLocal: string) => string,
  dayLocal: (v: string | null) => string,
): string {
  if (a.pagamento_inicial_pendente) return t("Awaiting the first payment. Access will be granted after confirmation.");
  switch (a.estado) {
    case "trial":
      if (!a.trial_ate) return t(ROTULO_DO_ESTADO.trial);
      return `${t("Free trial until")} ${dayLocal(a.trial_ate)}${a.assinaturas_vivas > 0 ? ` · ${t("1st charge scheduled")}` : ""}`;
    case "ativa":
      return a.cancela_no_fim && a.proximo_vencimento ? `${t("Canceled, access until")} ${dayLocal(a.proximo_vencimento)}` : t(ROTULO_DO_ESTADO.ativa);
    case "em_atraso":
      return a.vencida_desde ? `${t("Overdue since")} ${dayLocal(a.vencida_desde)}` : t(ROTULO_DO_ESTADO.em_atraso);
    case "cancelada":
      return a.proximo_vencimento && Date.parse(a.proximo_vencimento) > Date.now()
        ? `${t("Canceled, access until")} ${dayLocal(a.proximo_vencimento)}`
        : t(ROTULO_DO_ESTADO.cancelada);
  }
}

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { leituraAtrasada, type DadosDaVisaoGeral, type PassoDoChecklist } from "@/lib/cobranca/visao-geral";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/**
 * No topo de /admin/cobranca, em TODAS as abas, enquanto a chave é de teste: o
 * leigo que terminou os passos em teste acha que acabou, e a Stripe recusa
 * cartão real em modo de teste — as empresas não pagariam e seriam suspensas.
 */
export function FaixaDoModoDeTeste({ modo, idioma }: { modo: string | null; idioma: Idioma }) {
  if (modo !== "teste") return null;
  return (
    <p role="alert" className="rounded-md border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg">
      {traduzir(
        "Test mode: your real companies can't pay yet. When the test purchase works, switch to the production key in Connection.",
        idioma,
      )}
    </p>
  );
}

/**
 * A Visão geral (spec §7a, §9): o que falta até a primeira cobrança, se a
 * cobrança está viva, e o que é problema do dono. Sem hooks: desenhada pelo
 * servidor, no idioma de quem abriu.
 */
export function VisaoGeral({
  dados,
  checklist,
  idioma,
  agora,
}: {
  dados: DadosDaVisaoGeral;
  checklist: readonly PassoDoChecklist[];
  idioma: Idioma;
  agora: Date;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const quando = new Intl.DateTimeFormat(idioma, { dateStyle: "short", timeStyle: "short" });
  const proximo = checklist.find((p) => !p.feito);
  const atrasada = leituraAtrasada(dados.ultimaLeituraEm, agora, 7);
  const asaas = dados.provedor === "asaas";
  const problemas = [
    [dados.problemas.credencialInvalida, (dados.problemas.credencialInvalida === 1 ? t("{n} customer with failing reads: the key no longer works. Connect again on the Connection tab.") : t("{n} customers with failing reads: the key no longer works. Connect again on the Connection tab."))],
    [dados.problemas.cobrancaDupla, (dados.problemas.cobrancaDupla === 1 ? t("{n} customer with two active subscriptions. Cancel one in the provider's dashboard.") : t("{n} customers with two active subscriptions. Cancel one of each in the provider's dashboard."))],
    [dados.problemas.pagouCancelada, (dados.problemas.pagouCancelada === 1 ? t("{n} payment for an already canceled subscription. Give the company an extension or refund it at the provider.") : t("{n} payments for already canceled subscriptions. Give the companies an extension or refund them at the provider."))],
    [
      dados.problemas.avisosComErro,
      (dados.problemas.avisosComErro === 1 ? t("{n} provider notification with no matching company in the last 90 days.") : t("{n} provider notifications with no matching company in the last 90 days.")) +
        // O aviso do Asaas assina TODOS os pagamentos da conta: os de outras vendas também chegam aqui.
        (asaas ? ` ${t("If you use this Asaas account for other sales, these notifications are from those and can be ignored.")}` : ""),
    ],
    [
      dados.problemas.avisosRecusados,
      asaas
        ? (dados.problemas.avisosRecusados === 1 ? t("{n} Asaas notification rejected in the last 24 h: the token of the notification registered in Asaas isn't the system's. Connect again on the Connection tab; if the notification was registered by hand, replace its token with the new one.") : t("{n} Asaas notifications rejected in the last 24 h: the token of the notification registered in Asaas isn't the system's. Connect again on the Connection tab; if the notification was registered by hand, replace its token with the new one."))
        : (dados.problemas.avisosRecusados === 1 ? t("{n} payment notification rejected in the last 24 h: the signature doesn't match. Connect the key again on the Connection tab.") : t("{n} payment notifications rejected in the last 24 h: the signature doesn't match. Connect the key again on the Connection tab.")),
    ],
  ] as const;

  return (
    <div className="space-y-6">
      <Card className="space-y-3 p-6">
        <h2 className="text-base font-semibold">{t("First charge: what's missing")}</h2>
        <ol className="space-y-3">
          {checklist.map((p) => (
            <li key={p.id} data-passo={p.id} data-feito={String(p.feito)} className="flex gap-3">
              <span aria-hidden className={p.feito ? "text-success-fg" : "text-muted-foreground"}>
                {p.feito ? "✓" : "○"}
              </span>
              <div className="space-y-1">
                <p className={p.feito ? "text-sm text-muted-foreground line-through" : "text-sm font-medium"}>{t(p.titulo)}</p>
                {!p.feito && <p className="text-sm text-muted-foreground">{t(p.comoFazer)}</p>}
                {p === proximo && p.href && (
                  <Link href={p.href} className="text-sm font-medium underline">
                    {t("Do it now")}
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <Card className="space-y-2 p-6">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">{t("Billing status")}</h2>
          {dados.modo && <Badge variant={dados.modo === "producao" ? "success" : "warning"}>{t(dados.modo === "producao" ? "PRODUCTION" : "TEST MODE")}</Badge>}
        </div>
        <p className="text-sm">
          {t("Last provider notification:")}{" "}
          {dados.ultimoAvisoEm ? quando.format(new Date(dados.ultimoAvisoEm)) : t("none in the last 90 days")}
        </p>
        <p className={atrasada ? "text-sm text-error-fg" : "text-sm"}>
          {t("Last successful read:")}{" "}
          {dados.ultimaLeituraEm ? quando.format(new Date(dados.ultimaLeituraEm)) : t("none yet")}
          {atrasada && ` — ${t("more than 7 hours: check that the scheduler is running.")}`}
        </p>
      </Card>

      {problemas.some(([n]) => n > 0) && (
        <Card className="space-y-2 p-6" role="region" aria-label={t("Problems to solve")}>
          <h2 className="text-base font-semibold">{t("Problems to solve")}</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {problemas
              .filter(([n]) => n > 0)
              .map(([n, frase]) => (
                <li key={frase}>{frase.replace("{n}", String(n))}</li>
              ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

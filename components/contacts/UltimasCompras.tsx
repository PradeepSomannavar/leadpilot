"use client";

import { format } from "date-fns";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useUltimasCompras } from "@/hooks/contacts/useUltimasCompras";
import type { CompraDoContato } from "@/lib/leads/compras-do-contato";
import { rotuloDaRecorrencia } from "@/lib/leads/valor-recorrente";
import { ArrowRight } from "@/lib/ui/icons";

export function UltimasCompras({
  compras: purchases,
  erro: error = false,
  onTentarDeNovo: onRetryOfNew,
}: {
  compras: CompraDoContato[];
  erro?: boolean;
  onTentarDeNovo?: () => void;
}) {
  const t = useT();
  const localeOfData = useLocaleDeData();

  if (error) {
    return (
      <section data-testid="ultimas-compras">
        <h3 className="text-xs font-semibold text-text">{t("Latest purchases")}</h3>
        <div className="mt-2 space-y-1">
          <p className="text-xs text-error-fg">{t("I couldn't read the purchases.")}</p>
          {onRetryOfNew && (
            <Button size="sm" variant="outline" onClick={onRetryOfNew}>
              {t("Try again")}
            </Button>
          )}
        </div>
      </section>
    );
  }

  if (purchases.length === 0) return null;

  return (
    <section data-testid="ultimas-compras">
      <h3 className="text-xs font-semibold text-text">{t("Latest purchases")}</h3>
      <ul className="mt-2 space-y-1.5">
        {purchases.map((purchase) => {
          const recurring = rotuloDaRecorrencia(
            purchase.recurring_value_cents,
            purchase.recurring_period,
            purchase.currency ?? "BRL",
            { sufixo: t("/month") },
          );
          return (
          <li
            key={purchase.id}
            data-testid={`compra-${purchase.id}`}
            className="rounded-md border border-border p-2 text-xs"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate font-medium" data-testid="compra-titulo">
                {purchase.title}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground" data-testid="compra-valor">
                {formatMoney(purchase.value_cents, purchase.currency)}
                {recurring && (
                  <span data-testid="compra-recorrente" className="ml-1">
                    + {recurring}
                  </span>
                )}
              </span>
            </div>
            {purchase.closed_at && (
              <div className="mt-0.5 text-muted-foreground" data-testid="compra-data">
                {t("Won on {data}").replace(
                  "{data}",
                  format(new Date(purchase.closed_at), "dd/MM/yyyy", { locale: localeOfData }),
                )}
              </div>
            )}
            {purchase.campos.length > 0 && (
              <dl className="mt-1 space-y-0.5">
                {purchase.campos.map((field) => (
                  <div key={field.chave} className="flex gap-1" data-testid={`compra-campo-${field.chave}`}>
                    <dt className="shrink-0 text-muted-foreground">{field.rotulo}:</dt>
                    <dd className="min-w-0 truncate">{field.valor}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Button asChild size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs">
              <Link href={`/app/leads/${purchase.id}`} data-testid={`compra-abrir-${purchase.id}`}>
                {t("Open deal")}
                <ArrowRight size={12} className="ml-1" weight="regular" aria-hidden />
              </Link>
            </Button>
          </li>
          );
        })}
      </ul>
    </section>
  );
}

export function UltimasComprasDoContato({ contactId }: { contactId: string }) {
  const q = useUltimasCompras(contactId);
  if (q.isLoading) return null;
  return (
    <UltimasCompras
      compras={q.data ?? []}
      erro={q.isError}
      onTentarDeNovo={() => void q.refetch()}
    />
  );
}

function formatMoney(cents: number | null, currency: string | null): string {
  if (cents == null) return "—";
  const cur = currency ?? "BRL";
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: cur }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${cur}`;
  }
}

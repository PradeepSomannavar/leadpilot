"use client";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { copyToClipboard } from "@/lib/clipboard";
import { Info } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

export interface IntegrationField {
  rotulo: string;
  valor: string | null;
}

export function IntegrationTarget({
  campos: fields,
  ajuda: help,
  aviso: notice,
}: {
  campos: IntegrationField[];
  ajuda: ReactNode;
  aviso?: ReactNode;
}) {
  const t = useT();
  const filled = fields.filter((c): c is { rotulo: string; valor: string } => Boolean(c.valor));

  const copy = async () => {
    const text = filled.map((c) => `${c.rotulo}: ${c.valor}`).join("\n");
    if (await copyToClipboard(text)) toast.success(t("Copied."));
    else toast.error(t("Could not copy."));
  };

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="para-integrar">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t("To integrate")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              "These details connect another system to the same number. The token doesn't appear here — the icon next to it shows where to get it in the provider's dashboard.",
            )}
          </p>
        </div>
        <TooltipProvider delayDuration={150}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground"
                aria-label={t("Where to get the token")}
              >
                <Info size={18} aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs space-y-2 text-wrap">{help}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      <dl className="flex flex-col gap-2">
        {filled.map((c, i) => (
          <div key={i} className="flex flex-col gap-0.5">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {c.rotulo}
            </dt>
            <dd className="break-all font-mono text-xs">{c.valor}</dd>
          </div>
        ))}
      </dl>

      {notice ? (
        <p className="rounded-md border border-warning/40 bg-warning-bg p-2 text-xs text-warning-fg">
          {notice}
        </p>
      ) : null}

      <div>
        {filled.length > 0 ? (
          <Button size="sm" variant="outline" onClick={copy}>
            {t("Copy data")}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

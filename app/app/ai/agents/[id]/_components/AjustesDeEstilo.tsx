"use client";

import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { useSetStyleAdjustment, useStyleAdjustments } from "@/hooks/ai/useStyleAdjustments";

/**
 * ORGANIZATION configuration, although it appears alongside the agent's security
 * role: all published agents pass through the same send boundary.
 */
export function AjustesDeEstilo() {
  const t = useT();
  const query = useStyleAdjustments();
  const save = useSetStyleAdjustment();
// `?.ajustes?.find`: until the query returns, `data` exists without `ajustes`
  // in another key's cache, and calling `.find` directly crashed the entire screen …
  const current = query.data?.ajustes?.find((item) => item.ajuste === "sem_travessao_longo");
  const enabled = current?.enabled ?? false;
  const canEdit = query.data?.podeEditar ?? false;

  return (
    <Card className="space-y-2 p-4" data-testid="ajustes-de-estilo">
      <h3 className="text-sm font-medium">{t("Response style")}</h3>
      <p className="text-xs text-muted-foreground">{t("Before each message goes out")}</p>
      <div className="flex items-center gap-3">
        <Switch
          data-testid="ajuste-sem-travessao-longo"
          checked={enabled}
          disabled={!canEdit || query.isLoading || save.isPending}
          onCheckedChange={(enabled) =>
            save.mutate({ ajuste: "sem_travessao_longo", enabled })
          }
          aria-label="— → ,"
        />
        <code className="rounded-md bg-muted px-2 py-1 text-xs">— → ,</code>
        <span className="text-xs text-muted-foreground">
          {query.isLoading
            ? t("loading…")
            : enabled
              ? t("Turned on by you")
              : t("Turned off by you")}
        </span>
      </div>
    </Card>
  );
}

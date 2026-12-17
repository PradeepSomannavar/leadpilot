"use client";

import { useCallback, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { requestExtensionApi } from "@/components/extensions/api-client";
import { useT } from "@/hooks/i18n/useT";
import { randomId } from "@/lib/random-id";

interface ModuleCatalog {
  slug: string;
  nome: string;
  descricao: string;
}

interface ModuleInstalled {
  modulo: string;
  estado: "ativo" | "suspenso";
  instalado_em: string;
  reaplicado_em: string | null;
  motivo_suspensao: string | null;
}

interface ListingOfModules {
  disponiveis: readonly ModuleCatalog[];
  instalados: readonly ModuleInstalled[];
}

export function ModulesManager({ inicial: initial }: { inicial: ListingOfModules }) {
  const t = useT();
  const [state, setState] = useState(initial);
  const [installing, setInstalling] = useState<string | null>(null);
  const [errorLocal, setError] = useState<string | null>(null);

  const install = useCallback(async (slug: string) => {
    setInstalling(slug);
    setError(null);
    const idempotencyKey = randomId();
    const result = await requestExtensionApi<{ operationId: string; appliedNow: boolean }>(
      "/api/v1/modulos/instalar",
      {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ modulo: slug }),
      },
    );
    if (!result.ok) {
      setError(result.error.message);
      setInstalling(null);
      return;
    }
    const reloaded = await requestExtensionApi<ListingOfModules>("/api/v1/modulos");
    if (reloaded.ok) setState(reloaded.data);
    setInstalling(null);
  }, []);

  const installedBySlug = new Map(state.instalados.map((m) => [m.modulo, m]));

  return (
    <div className="space-y-4">
      {errorLocal ? (
        <p role="alert" className="text-sm text-destructive" data-testid="modulos-erro">
          {errorLocal}
        </p>
      ) : null}
      {state.disponiveis.map((module) => {
        const installed = installedBySlug.get(module.slug);
        return (
          <Card key={module.slug} className="p-5" data-testid={`modulo-${module.slug}`}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold">{t(module.nome)}</h3>
                  {installed ? (
                    <Badge variant={installed.estado === "ativo" ? "success" : "destructive"}>
                      {installed.estado === "ativo" ? t("Installed") : t("Suspended")}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-1 max-w-xl text-sm text-text-muted">{t(module.descricao)}</p>
                {installed?.motivo_suspensao ? (
                  <p className="mt-1 text-xs text-destructive">
                    {t("Suspended")}: {installed.motivo_suspensao}
                  </p>
                ) : null}
              </div>
              {installed ? null : (
                <Button
                  size="sm"
                  onClick={() => void install(module.slug)}
                  disabled={installing === module.slug}
                  data-testid={`instalar-${module.slug}`}
                >
                  {installing === module.slug ? t("Installing…") : t("Install")}
                </Button>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

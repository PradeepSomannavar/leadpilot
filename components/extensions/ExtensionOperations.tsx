"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import type { ExtensionOperationView } from "@/lib/extensions/view";
import { ehTrocaParaVersaoMenor } from "@/lib/extensions/versao";
import { ArrowsClockwise, X } from "@/lib/ui/icons";

import { organizacoesComElaAtiva, organizacoesDesativadas } from "./frases-de-versao";

const OPERATION_STATUS: Record<
  ExtensionOperationView["status"],
  { label: string; variant: "neutral" | "success" | "warning" | "error" }
> = {
  preparing: { label: "Preparando", variant: "warning" },
  completed: { label: "Completed", variant: "success" },
  failed: { label: "Failed", variant: "error" },
  cancelled: { label: "Canceled", variant: "neutral" },
};

/** Título do recibo. `update` para uma versão menor não é "Atualização": é troca de versão. */
function operationTitle(operation: ExtensionOperationView, t: (texto: string) => string): string {
  switch (operation.kind) {
    case "catalog_admission":
      return t("Catalog admission");
    case "install":
      return t("Installation");
    case "update":
      return ehTrocaParaVersaoMenor(operation) ? t("Version switch") : t("Update");
    case "revert":
      return t("Switch undone");
    case "removal":
      return t("Removal");
    case "configure":
      return t("Configuration");
    case "module_install":
      return t("Module installation");
  }
}

function operationSubject(operation: ExtensionOperationView, t: (texto: string) => string): string {
  // O recibo de módulo não tem editor: `name` é o nome do módulo, e `publisher` fica nulo.
  if (operation.kind === "module_install" && operation.name) return t("Module {nome}").replace("{nome}", operation.name);
  if (!operation.publisher || !operation.name) return t("Platform operation");
  const identity = `${operation.publisher}/${operation.name}`;
  const count = operation.organizations_affected;
  if ((operation.kind === "update" || operation.kind === "revert") && operation.from_version && operation.to_version) {
    const base = `${identity} ${operation.from_version} → ${operation.to_version}`;
    return count !== null ? `${base} · ${organizacoesComElaAtiva(t, count)}` : base;
  }
  const base = `${identity}${operation.version ? `@${operation.version}` : ""}`;
  return operation.kind === "removal" && count !== null
    ? `${base} · ${organizacoesDesativadas(t, count)}`
    : base;
}

export function ExtensionOperations({
  actorId,
  installBusy,
  operations,
  ocupado,
  actionsDisabled,
  onVerify,
  onCancel,
}: {
  /** Quem está vendo. Só o autor do pedido retoma uma preparação; qualquer responsável cancela. */
  actorId: string;
  /** O pedido desta aba para a mesma identidade ainda está em curso: retomar dispararia um segundo download. */
  installBusy: (operation: ExtensionOperationView) => boolean;
  operations: ExtensionOperationView[];
  /** Este alvo tem pedido desta aba em voo (ver `emVoo` na gestão). */
  ocupado: (alvo: string) => boolean;
  actionsDisabled: boolean;
  onVerify: (operation: ExtensionOperationView) => Promise<void>;
  onCancel: (operation: ExtensionOperationView) => Promise<void>;
}) {
  const t = useT();
  const locale = useIdioma();
  return (
    <section aria-labelledby="extension-operations-title" className="space-y-3">
      <div>
        <h2 id="extension-operations-title" className="text-lg font-semibold">
          {t("Recent activity")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("This history is shared between tabs and shows the confirmed result.")}
        </p>
      </div>
      <div className="space-y-2">
        {operations.map((operation) => {
          const status = OPERATION_STATUS[operation.status];
          const isUpdate = operation.kind === "update";
          const isDowngrade = isUpdate && ehTrocaParaVersaoMenor(operation);
          return (
            <Card
              key={operation.id}
              className="p-4"
              data-testid={`extension-operation-${operation.id}`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold">{operationTitle(operation, t)}</h3>
                    <Badge variant={status.variant}>{t(status.label)}</Badge>
                  </div>
                  <p className="mt-1 text-xs break-all text-muted-foreground">
                    {operationSubject(operation, t)}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-text-subtle">
                    {operation.id} · {new Date(operation.updated_at).toLocaleString(locale)}
                  </p>
                  {operation.error_message ? (
                    <div className="mt-3 rounded-md bg-error-bg p-3 text-sm">
                      <p className="font-medium text-error-fg">{t(operation.error_message)}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {operation.kind === "install"
                          ? t("Check the admitted catalog and try the installation again.")
                          : isUpdate
                            ? t(
                                "The installed version stays the same. Check the admitted catalog and request the switch again.",
                              )
                            : t("Review the file or the indicated setting and try again.")}
                      </p>
                    </div>
                  ) : null}
                </div>
                {operation.status === "preparing" ? (
                  <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-start">
                    {operation.actor_id !== actorId ? (
                      <p
                        className="max-w-56 text-xs text-muted-foreground"
                        data-testid={`extension-operation-other-actor-${operation.id}`}
                      >
                        {t(
                          "Request from another installation owner: only whoever requested it can resume it. You can cancel it.",
                        )}
                      </p>
                    ) : (
                    <Button
                      data-testid={`extension-operation-verify-${operation.id}`}
                      variant="outline"
                      size="sm"
                      disabled={
                        actionsDisabled ||
                        ocupado(`operation:${operation.id}`) ||
                        installBusy(operation)
                      }
                      onClick={() => void onVerify(operation)}
                    >
                      <ArrowsClockwise aria-hidden />
                      {isDowngrade
                        ? t("Check version switch")
                        : isUpdate
                          ? t("Check update")
                          : t("Check installation")}
                    </Button>
                    )}
                    <Button
                      data-testid={`extension-operation-cancel-${operation.id}`}
                      variant="ghost"
                      size="sm"
                      disabled={actionsDisabled || ocupado(`cancel:${operation.id}`)}
                      onClick={() => void onCancel(operation)}
                    >
                      <X aria-hidden />
                      {isDowngrade
                        ? t("Cancel version switch")
                        : isUpdate
                          ? t("Cancel update")
                          : t("Cancel preparation")}
                    </Button>
                  </div>
                ) : null}
              </div>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

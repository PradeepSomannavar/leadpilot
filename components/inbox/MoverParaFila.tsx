"use client";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useDefinirFilaDaConversa } from "@/hooks/inbox/useDefinirFilaDaConversa";
import { useSectors, type Sector } from "@/hooks/team/useSectors";
import { ApiError } from "@/lib/api/types";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { cn } from "@/lib/utils";

export function podeMoverParaFila(args: {
  papel: Role | undefined;
  modulos: readonly string[];
  encerrada: boolean;
  plataformaAdmin?: boolean;
}): boolean {
  if (args.encerrada) return false;
  if (!args.modulos.includes("setores")) return false;
  if (args.plataformaAdmin) return true;
  return args.papel != null && ROLE_RANK[args.papel] >= ROLE_RANK.agent;
}

function PointOfQueue({ cor: colorLocal, id }: { cor: string | null; id: string }) {
  if (colorLocal === null) return null;
  return (
    <span
      aria-hidden
      data-cor-da-fila={id}
      className="inline-block size-2 shrink-0 rounded-full"
      style={{ backgroundColor: colorLocal }}
    />
  );
}

interface ItemProps {
  encerrada: boolean;
  onAbrir: () => void;
}

export function ItemMoverParaFila({ onAbrir: onOpen, encerrada: closed }: ItemProps) {
  const t = useT();
  const { user, activeOrg } = useAuth();
  const modules = activeOrg?.modulos_ligados ?? [];
  const can = podeMoverParaFila({
    papel: activeOrg?.role,
    modulos: modules,
    encerrada: closed,
    plataformaAdmin: user.is_platform_admin === true && !user.support,
  });
  if (!can) return null;
  return (
    <>
      <DropdownMenuSeparator data-testid="separador-mover-para-fila" />
      <DropdownMenuItem
        data-testid="acao-mover-para-fila"
        title={t("Classifies this conversation into another support queue.")}
        onSelect={() => onOpen()}
      >
        <span className="inline-flex items-center gap-2">{t("Move to queue")}</span>
      </DropdownMenuItem>
    </>
  );
}

interface DialogProps {
  conversationId: string;
  filaAtual: string | null;
  aberto: boolean;
  onAbertoChange: (openLocal: boolean) => void;
}

export function DialogoMoverParaFila({
  conversationId,
  filaAtual: queueCurrent,
  aberto: openLocal2,
  onAbertoChange: onOpenChangeLocal,
}: DialogProps) {
  const t = useT();
  const { activeOrg } = useAuth();
  const modulesLocal = activeOrg?.modulos_ligados ?? [];
  const { data: responseOfQueues } = useSectors(modulesLocal.includes("setores") && openLocal2);
  const queues: Sector[] = responseOfQueues?.data ?? [];
  const move = useDefinirFilaDaConversa();
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!openLocal2) {
      setChosen(null);
      setError(null);
    }
  }, [openLocal2]);

  async function confirm() {
    if (chosen === null || move.isPending) return;
    setError(null);
    try {
      await move.mutateAsync({ conversationId, sectorId: chosen });
      onOpenChangeLocal(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("We couldn't move the conversation to another queue."));
    }
  }

  return (
    <Dialog open={openLocal2} onOpenChange={onOpenChangeLocal}>
      <DialogContent data-testid="dialogo-mover-para-fila">
        <DialogHeader>
          <DialogTitle>{t("Move to queue")}</DialogTitle>
          <DialogDescription>
            {t("Choose the queue this conversation goes to. If it has no owner, it goes back to distribution.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1">
          {queues.map((queue) => (
            <button
              key={queue.id}
              type="button"
              data-fila={queue.id}
              aria-pressed={chosen === queue.id}
              onClick={() => setChosen(queue.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-xs transition-colors",
                "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                chosen === queue.id
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-border bg-transparent hover:bg-surface-elevated",
              )}
            >
              <PointOfQueue cor={queue.color} id={queue.id} />
              <span className="min-w-0 flex-1 truncate">{queue.name}</span>
              {queue.id === queueCurrent && (
                <span className="shrink-0 text-[10px] text-text-subtle">{t("Current queue")}</span>
              )}
            </button>
          ))}
          {queues.length === 0 && (
            <p className="px-1 py-2 text-xs text-text-subtle">{t("No queues registered.")}</p>
          )}
        </div>

        {error !== null && (
          <p role="alert" className="text-xs text-destructive" data-testid="erro-ao-mover-de-fila">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChangeLocal(false)}>
            {t("Cancel")}
          </Button>
          <Button disabled={chosen === null || move.isPending} onClick={() => void confirm()}>
            {move.isPending ? t("Moving…") : t("Move")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

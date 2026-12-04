"use client";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useT } from "@/hooks/i18n/useT";
import { ArrowRight, Archive, Check, Pause, Robot, X } from "@/lib/ui/icons";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

interface Props {
  quantidade: number;
  pendente: boolean;
  onFechar: () => void;
  onArquivar: () => void;
  onMarcarComoLida: () => void;
  onPausarIa: () => void;
  onDevolverAoAutomatico: () => void;
  onTransferir: (toUserId: string, reason?: string) => void;
  onLimpar: () => void;
}

export function BarraDeAcoesEmLote({
  quantidade: quantity,
  pendente: pending,
  onFechar: onClose,
  onArquivar: onArchive,
  onMarcarComoLida: onMarkAsRead,
  onPausarIa: onPauseAi,
  onDevolverAoAutomatico: onReleaseOnAutomatic,
  onTransferir: onTransfer,
  onLimpar: onClear,
}: Props) {
  const t = useT();
  const [transferOpen, setTransferOpen] = useState(false);
  const [destination, setDestination] = useState("");
  const [reasonLocal, setReason] = useState("");
  const members = useAssignableMembers(transferOpen);
  const list = members.data ?? [];

  if (quantity === 0) return null;

  const confirmTransfer = () => {
    if (!destination) {
      toast.error(t("Choose who to transfer to."));
      return;
    }
    onTransfer(destination, reasonLocal.trim() || undefined);
    setTransferOpen(false);
    setDestination("");
    setReason("");
  };

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 border-b border-border bg-surface-elevated px-3 py-2"
      role="toolbar"
      aria-label={t("Bulk actions")}
      data-testid="barra-de-acoes-em-lote"
    >
      <span className="mr-1 text-xs font-medium text-foreground">
        {quantity === 1
          ? t("1 conversation selected")
          : `${quantity} ${t("conversations selected")}`}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={onClose}
        data-testid="lote-fechar"
      >
        {t("Close")}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={onMarkAsRead}
        data-testid="lote-marcar-como-lida"
      >
        {t("Mark as read")}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={pending}>
            {t("More actions")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel>{t("Bulk actions")}</DropdownMenuLabel>
          <DropdownMenuItem
            onSelect={onArchive}
            data-testid="lote-arquivar"
          >
            <Archive size={14} className="mr-2" aria-hidden />
            {t("Archive")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onPauseAi} data-testid="lote-pausar-ia">
            <Pause size={14} className="mr-2" aria-hidden />
            {t("Pause AI")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={onReleaseOnAutomatic}
            data-testid="lote-devolver-ao-automatico"
          >
            <Robot size={14} className="mr-2" aria-hidden />
            {t("Return to automatic")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => setTransferOpen(true)}
            data-testid="lote-transferir"
          >
            <ArrowRight size={14} className="mr-2" aria-hidden />
            {t("Transfer to…")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        size="sm"
        variant="ghost"
        onClick={onClear}
        className="ml-auto"
        aria-label={t("Clear selection")}
        data-testid="lote-limpar"
      >
        <X size={14} aria-hidden />
      </Button>

      <Dialog
        open={transferOpen}
        onOpenChange={(v) => {
          setTransferOpen(v);
          if (!v) {
            setDestination("");
            setReason("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {quantity === 1
                ? t("Transfer the selected conversation")
                : `${t("Transfer")} ${quantity} ${t("conversations selected")}`}
            </DialogTitle>
            <DialogDescription>
              {t("Each conversation is transferred the usual way, with its own event and audit.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="lote-destino">{t("For whom")}</Label>
              <Select value={destination} onValueChange={setDestination}>
                <SelectTrigger id="lote-destino">
                  <SelectValue placeholder={t("Choose an agent")} />
                </SelectTrigger>
                <SelectContent>
                  {list.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {rotuloDoMembro(m, t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!members.isLoading && list.length === 0 && (
                <p className="text-xs text-text-subtle">
                  {t("No agent available to transfer to.")}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lote-motivo">{t("Reason (optional)")}</Label>
              <Textarea
                id="lote-motivo"
                value={reasonLocal}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTransferOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={confirmTransfer}
              disabled={pending || destination.length === 0}
              data-testid="lote-transferir-confirmar"
            >
              <Check size={14} className="mr-1.5" aria-hidden />
              {t("Transfer")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

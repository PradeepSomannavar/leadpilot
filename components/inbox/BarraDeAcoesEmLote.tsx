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
  /** Quantas conversas estão marcadas. Zero = a barra não existe. */
  quantidade: number;
  pendente: boolean;
  onFechar: () => void;
  onArquivar: () => void;
  onMarcarComoLida: () => void;
  onPausarIa: () => void;
  onDevolverAoAutomatico: () => void;
  /** Abre o diálogo de destino e devolve `(to_user_id, reason)`. */
  onTransferir: (toUserId: string, reason?: string) => void;
  onLimpar: () => void;
}

/**
 * A barra de ações do lote da Inbox (#2484, fatia F1).
 *
 * Ela SÓ EXISTE com seleção: `quantidade === 0` devolve `null`. Uma barra
 * permanente ocuparia a única linha estreita da lista ensinando o olho a
 * ignorá-la — e é justamente a área onde moram as ações de risco.
 *
 * Fechar e Marcar como lida ficam na frente: são os dois gestos do relato da
 * issue ("fechar e abrir toda hora está complicado"). Arquivar, Pausar IA,
 * Devolver ao automático e Transferir para… moram no "Mais ações" — a coluna
 * da lista tem ~380px, e sete botões lado a lado não caberiam sem quebrar o
 * layout na largura mais apertada.
 *
 * A organização NÃO passa por aqui: a rota de lote lê a org da sessão. Esta
 * barra só escolhe a ação e os ids já marcados.
 */
export function BarraDeAcoesEmLote({
  quantidade,
  pendente,
  onFechar,
  onArquivar,
  onMarcarComoLida,
  onPausarIa,
  onDevolverAoAutomatico,
  onTransferir,
  onLimpar,
}: Props) {
  const t = useT();
  const [transferirAberto, setTransferirAberto] = useState(false);
  const [destino, setDestino] = useState("");
  const [motivo, setMotivo] = useState("");
  const membros = useAssignableMembers(transferirAberto);
  const lista = membros.data ?? [];

  if (quantidade === 0) return null;

  const confirmarTransferencia = () => {
    if (!destino) {
      toast.error(t("Choose who to transfer to."));
      return;
    }
    onTransferir(destino, motivo.trim() || undefined);
    setTransferirAberto(false);
    setDestino("");
    setMotivo("");
  };

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 border-b border-border bg-surface-elevated px-3 py-2"
      role="toolbar"
      aria-label={t("Bulk actions")}
      data-testid="barra-de-acoes-em-lote"
    >
      <span className="mr-1 text-xs font-medium text-foreground">
        {quantidade === 1
          ? t("1 conversation selected")
          : `${quantidade} ${t("conversations selected")}`}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={pendente}
        onClick={onFechar}
        data-testid="lote-fechar"
      >
        {t("Close")}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={pendente}
        onClick={onMarcarComoLida}
        data-testid="lote-marcar-como-lida"
      >
        {t("Mark as read")}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={pendente}>
            {t("More actions")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel>{t("Bulk actions")}</DropdownMenuLabel>
          <DropdownMenuItem
            onSelect={onArquivar}
            data-testid="lote-arquivar"
          >
            <Archive size={14} className="mr-2" aria-hidden />
            {t("Archive")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onPausarIa} data-testid="lote-pausar-ia">
            <Pause size={14} className="mr-2" aria-hidden />
            {t("Pause AI")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={onDevolverAoAutomatico}
            data-testid="lote-devolver-ao-automatico"
          >
            <Robot size={14} className="mr-2" aria-hidden />
            {t("Return to automatic")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => setTransferirAberto(true)}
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
        onClick={onLimpar}
        className="ml-auto"
        aria-label={t("Clear selection")}
        data-testid="lote-limpar"
      >
        <X size={14} aria-hidden />
      </Button>

      <Dialog
        open={transferirAberto}
        onOpenChange={(v) => {
          setTransferirAberto(v);
          if (!v) {
            setDestino("");
            setMotivo("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {quantidade === 1
                ? t("Transfer the selected conversation")
                : `${t("Transfer")} ${quantidade} ${t("conversations selected")}`}
            </DialogTitle>
            <DialogDescription>
              {t("Each conversation is transferred the usual way, with its own event and audit.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="lote-destino">{t("For whom")}</Label>
              <Select value={destino} onValueChange={setDestino}>
                <SelectTrigger id="lote-destino">
                  <SelectValue placeholder={t("Choose an agent")} />
                </SelectTrigger>
                <SelectContent>
                  {lista.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {rotuloDoMembro(m, t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!membros.isLoading && lista.length === 0 && (
                <p className="text-xs text-text-subtle">
                  {t("No agent available to transfer to.")}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lote-motivo">{t("Reason (optional)")}</Label>
              <Textarea
                id="lote-motivo"
                value={motivo}
                maxLength={500}
                onChange={(e) => setMotivo(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTransferirAberto(false)}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={confirmarTransferencia}
              disabled={pendente || destino.length === 0}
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

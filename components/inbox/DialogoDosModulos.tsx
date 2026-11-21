"use client";

/**
 * O DIÁLOGO QUE ESCOLHE A LATERAL (#3008) — quais módulos aparecem e em que
 * ordem.
 */

import { useCallback, useState } from "react";
import { DragDropContext, Draggable, Droppable, type DropResult } from "@hello-pangea/dnd";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import {
  ROTULO_DO_MODULO,
  moverModulo,
  modulosPadrao,
  type ModuloDaLateral,
} from "@/lib/inbox/modulos-da-lateral";
import { ArrowsClockwise, DragHandle, Gear } from "@/lib/ui/icons";

import { salvarModulosDaLateral, type ErroDosModulosDaLateral } from "@/app/actions/inbox/modulosDaLateral";

interface Props {
  /** A lista GRAVADA, já normalizada pelo servidor. */
  modulos: ModuloDaLateral[];
  /** Chamado com o que o servidor gravou — o que a lateral deve desenhar. */
  onSalvos: (modulos: ModuloDaLateral[]) => void;
}

const MENSAGEM_DO_ERRO: Record<ErroDosModulosDaLateral, string> = {
  sessao: "Your session expired. Sign in again to save the sidebar.",
  somente_leitura: "This access is read-only: the sidebar can't be saved.",
  validacao: "The submitted choice isn't valid. Reload the page and try again.",
  falha: "We couldn't save the sidebar. Try again.",
};

export function DialogoDosModulos({ modulos, onSalvos }: Props) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const [rascunho, setRascunho] = useState<ModuloDaLateral[]>(modulos);
  const [salvando, setSalvando] = useState(false);

  /**
   * O rascunho nasce do GRAVADO a cada abertura: sair sem salvar não deixa
   * resíduo para a próxima vez.
   */
  const aoMudarAbertura = useCallback((proximo: boolean) => {
    if (proximo) setRascunho(modulos);
    setAberto(proximo);
  }, [modulos]);

  const alternar = useCallback((id: string, visivel: boolean) => {
    setRascunho((atual) => atual.map((m) => (m.id === id ? { ...m, visivel } : m)));
  }, []);

  const mover = useCallback((de: number, para: number) => {
    setRascunho((atual) => moverModulo(atual, de, para));
  }, []);

  const aoSoltar = useCallback((resultado: DropResult) => {
    if (!resultado.destination) return;
    if (resultado.source.index === resultado.destination.index) return;
    mover(resultado.source.index, resultado.destination.index);
  }, [mover]);

  const salvar = useCallback(async () => {
    setSalvando(true);
    try {
      const resposta = await salvarModulosDaLateral(rascunho);
      if (!resposta.ok) {
        toast.error(t(MENSAGEM_DO_ERRO[resposta.erro]));
        return;
      }
      onSalvos(resposta.modulos);
      toast.success(t("Inbox sidebar updated."));
      setAberto(false);
    } catch {
      toast.error(t(MENSAGEM_DO_ERRO.falha));
    } finally {
      setSalvando(false);
    }
  }, [onSalvos, rascunho, t]);

  const escondidos = rascunho.filter((m) => !m.visivel).length;

  return (
    <Dialog open={aberto} onOpenChange={aoMudarAbertura}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={t("Customize sidebar")}
          title={t("Customize sidebar")}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface hover:text-text focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Gear size={14} aria-hidden />
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Customize sidebar")}</DialogTitle>
          <DialogDescription>
            {t(
              "Choose what appears in this sidebar and in what order. It applies to you — your colleagues keep theirs.",
            )}
          </DialogDescription>
        </DialogHeader>

        <DragDropContext onDragEnd={aoSoltar}>
          <Droppable droppableId="modulos-da-lateral">
            {(provido) => (
              <ul ref={provido.innerRef} {...provido.droppableProps} className="space-y-1.5">
                {rascunho.map((modulo, indice) => (
                  <Draggable key={modulo.id} draggableId={modulo.id} index={indice}>
                    {(arrastavel) => (
                      <li
                        ref={arrastavel.innerRef}
                        {...arrastavel.draggableProps}
                        data-testid={`modulo-${modulo.id}`}
                        className="flex items-center gap-2 rounded-md border border-border bg-background p-2"
                      >
                        <span
                          {...arrastavel.dragHandleProps}
                          aria-label={t("Drag to reorder")}
                          className="shrink-0 cursor-grab text-muted-foreground"
                        >
                          <DragHandle size={14} aria-hidden />
                        </span>
                        <span className="flex-1 text-sm">{t(ROTULO_DO_MODULO[modulo.id])}</span>
                        {/* Os botões existem para quem não arrasta: teclado,
                            leitor de tela e ponteiro impreciso. Desabilitados
                            nas pontas, para o gesto não parecer possível. */}
                        <button
                          type="button"
                          aria-label={`${t("Move up")} · ${t(ROTULO_DO_MODULO[modulo.id])}`}
                          disabled={indice === 0}
                          onClick={() => mover(indice, indice - 1)}
                          className="h-6 w-6 rounded-md text-xs text-muted-foreground hover:bg-surface disabled:opacity-40"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={`${t("Move down")} · ${t(ROTULO_DO_MODULO[modulo.id])}`}
                          disabled={indice === rascunho.length - 1}
                          onClick={() => mover(indice, indice + 1)}
                          className="h-6 w-6 rounded-md text-xs text-muted-foreground hover:bg-surface disabled:opacity-40"
                        >
                          ↓
                        </button>
                        <Switch
                          checked={modulo.visivel}
                          onCheckedChange={(visivel) => alternar(modulo.id, visivel)}
                          aria-label={`${t("Show module")} · ${t(ROTULO_DO_MODULO[modulo.id])}`}
                        />
                      </li>
                    )}
                  </Draggable>
                ))}
                {provido.placeholder}
              </ul>
            )}
          </Droppable>
        </DragDropContext>

        {escondidos > 0 && (
          <p className="text-xs text-muted-foreground">
            {t("Hidden modules still exist: nothing is deleted or turned off in the CRM.")}
          </p>
        )}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setRascunho(modulosPadrao())}
            disabled={salvando}
          >
            <ArrowsClockwise size={14} className="mr-1" aria-hidden />
            {t("Restore default")}
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setAberto(false)} disabled={salvando}>
              {t("Cancel")}
            </Button>
            <Button type="button" onClick={() => void salvar()} disabled={salvando}>
              {salvando ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

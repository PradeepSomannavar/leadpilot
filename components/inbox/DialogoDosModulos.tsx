"use client";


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
  modulos: ModuloDaLateral[];
  onSalvos: (modules: ModuloDaLateral[]) => void;
}

const MESSAGE_OF_ERROR: Record<ErroDosModulosDaLateral, string> = {
  sessao: "Your session expired. Sign in again to save the sidebar.",
  somente_leitura: "This access is read-only: the sidebar can't be saved.",
  validacao: "The submitted choice isn't valid. Reload the page and try again.",
  falha: "We couldn't save the sidebar. Try again.",
};

export function DialogoDosModulos({ modulos: modulesLocal, onSalvos: onSavedItems }: Props) {
  const t = useT();
  const [openLocal, setOpen] = useState(false);
  const [draft, setDraft] = useState<ModuloDaLateral[]>(modulesLocal);
  const [saving, setSaving] = useState(false);

  const onChangeOpening = useCallback((next: boolean) => {
    if (next) setDraft(modulesLocal);
    setOpen(next);
  }, [modulesLocal]);

  const toggle = useCallback((id: string, visible: boolean) => {
    setDraft((current) => current.map((m) => (m.id === id ? { ...m, visivel: visible } : m)));
  }, []);

  const move = useCallback((of: number, to: number) => {
    setDraft((currentLocal) => moverModulo(currentLocal, of, to));
  }, []);

  const onDrop = useCallback((result: DropResult) => {
    if (!result.destination) return;
    if (result.source.index === result.destination.index) return;
    move(result.source.index, result.destination.index);
  }, [move]);

  const save = useCallback(async () => {
    setSaving(true);
    try {
      const response = await salvarModulosDaLateral(draft);
      if (!response.ok) {
        toast.error(t(MESSAGE_OF_ERROR[response.erro]));
        return;
      }
      onSavedItems(response.modulos);
      toast.success(t("Inbox sidebar updated."));
      setOpen(false);
    } catch {
      toast.error(t(MESSAGE_OF_ERROR.falha));
    } finally {
      setSaving(false);
    }
  }, [onSavedItems, draft, t]);

  const hiddenItems = draft.filter((m) => !m.visivel).length;

  return (
    <Dialog open={openLocal} onOpenChange={onChangeOpening}>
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

        <DragDropContext onDragEnd={onDrop}>
          <Droppable droppableId="modulos-da-lateral">
            {(provided) => (
              <ul ref={provided.innerRef} {...provided.droppableProps} className="space-y-1.5">
                {draft.map((module, indexLocal) => (
                  <Draggable key={module.id} draggableId={module.id} index={indexLocal}>
                    {(draggable) => (
                      <li
                        ref={draggable.innerRef}
                        {...draggable.draggableProps}
                        data-testid={`modulo-${module.id}`}
                        className="flex items-center gap-2 rounded-md border border-border bg-background p-2"
                      >
                        <span
                          {...draggable.dragHandleProps}
                          aria-label={t("Drag to reorder")}
                          className="shrink-0 cursor-grab text-muted-foreground"
                        >
                          <DragHandle size={14} aria-hidden />
                        </span>
                        <span className="flex-1 text-sm">{t(ROTULO_DO_MODULO[module.id])}</span>
                        <button
                          type="button"
                          aria-label={`${t("Move up")} · ${t(ROTULO_DO_MODULO[module.id])}`}
                          disabled={indexLocal === 0}
                          onClick={() => move(indexLocal, indexLocal - 1)}
                          className="h-6 w-6 rounded-md text-xs text-muted-foreground hover:bg-surface disabled:opacity-40"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={`${t("Move down")} · ${t(ROTULO_DO_MODULO[module.id])}`}
                          disabled={indexLocal === draft.length - 1}
                          onClick={() => move(indexLocal, indexLocal + 1)}
                          className="h-6 w-6 rounded-md text-xs text-muted-foreground hover:bg-surface disabled:opacity-40"
                        >
                          ↓
                        </button>
                        <Switch
                          checked={module.visivel}
                          onCheckedChange={(visibleLocal) => toggle(module.id, visibleLocal)}
                          aria-label={`${t("Show module")} · ${t(ROTULO_DO_MODULO[module.id])}`}
                        />
                      </li>
                    )}
                  </Draggable>
                ))}
                {provided.placeholder}
              </ul>
            )}
          </Droppable>
        </DragDropContext>

        {hiddenItems > 0 && (
          <p className="text-xs text-muted-foreground">
            {t("Hidden modules still exist: nothing is deleted or turned off in the CRM.")}
          </p>
        )}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setDraft(modulosPadrao())}
            disabled={saving}
          >
            <ArrowsClockwise size={14} className="mr-1" aria-hidden />
            {t("Restore default")}
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              {t("Cancel")}
            </Button>
            <Button type="button" onClick={() => void save()} disabled={saving}>
              {saving ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

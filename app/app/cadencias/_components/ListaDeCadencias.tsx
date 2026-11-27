"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useCadencias } from "@/hooks/cadencias/useCadencias";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type { Cadencia, StatusDaCadencia } from "@/lib/cadencias/tipos";
import { EnvelopeSimple, Info, Plus, Trash } from "@/lib/ui/icons";

const VARIANTE: Record<StatusDaCadencia, "success" | "warning" | "neutral"> = {
  ativa: "success",
  pausada: "warning",
  rascunho: "neutral",
};
const STATUS_LABEL: Record<StatusDaCadencia, string> = {
  ativa: "Active",
  pausada: "Paused",
  rascunho: "Draft",
};

export function ListaDeCadencias() {
  const t = useT();
  const locale = useTagDeIdioma();
  const router = useRouter();
  const { lista: cadences, criar: create, excluir: remove, carregando: loading, erro: error, recarregar: reload, carregarMais: loadMore, temMais: hasMore, carregandoMais: loadingMore, erroMais: loadMoreError } = useCadencias();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [pendingDeletion, setPendingDeletion] = useState<Cadencia | null>(null);

  return (
    <div className="space-y-4 p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{t("Sequences")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("Email sequences with manual enrollment, sending window and unsubscribe.")}
          </p>
        </div>
        <Button onClick={() => setCreateDialogOpen(true)} data-testid="nova-cadencia">
          <Plus size={14} aria-hidden className="mr-2" /> {t("New sequence")}
        </Button>
      </header>

      <div className="flex gap-2 rounded-md border border-info/30 bg-info-bg p-3 text-xs text-info-fg">
        <Info size={14} aria-hidden className="mt-0.5 shrink-0" />
        <span>
          {t("Sending uses the installation's email. Replies and bounces still need to be followed up by the team.")}
        </span>
      </div>

      {error ? <Card role="alert" className="space-y-3 p-6"><p>{t("We couldn't load the sequences.")}</p><Button variant="outline" onClick={reload}>{t("Try again")}</Button></Card> : loading ? (
        <Skeleton className="h-40" />
      ) : cadences.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 p-10 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent">
            <EnvelopeSimple size={24} aria-hidden />
          </span>
          <p className="font-medium">{t("No sequences yet")}</p>
          <p className="max-w-md text-sm text-text-muted">
            {t("Create a sequence for each segment you prospect — for example, pulp and paper.")}
          </p>
          <Button className="mt-2" onClick={() => setCreateDialogOpen(true)}>
            <Plus size={14} aria-hidden className="mr-2" /> {t("New sequence")}
          </Button>
        </Card>
      ) : (
        <Card className="divide-y divide-border">
          {cadences.map((c) => {
            return (
              <div
                key={c.id}
                className="flex flex-col gap-2 p-4 transition-colors hover:bg-surface-elevated sm:flex-row sm:items-center sm:justify-between"
              >
                <Link href={`/app/cadencias/${c.id}`} className="min-w-0 flex-1">
                  <p className="truncate font-medium">{c.nome}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                    {c.configuracao.tagDoSegmento ? (
                      <span className="rounded-sm bg-accent-soft px-1.5 py-0.5 font-mono text-xs text-accent">
                        {c.configuracao.tagDoSegmento}
                      </span>
                    ) : (
                      <span className="text-xs text-warning-fg">{t("No segment")}</span>
                    )}

                  </p>
                </Link>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="text-sm text-muted-foreground">
                    {t("Edited on")}{" "}
                    {new Date(c.atualizadaEm).toLocaleDateString(locale, { day: "2-digit", month: "2-digit" })}
                  </span>
                  <Badge variant={VARIANTE[c.status]}>{t(STATUS_LABEL[c.status])}</Badge>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("Delete sequence")}
                    onClick={() => setPendingDeletion(c)}
                  >
                    <Trash size={16} aria-hidden />
                  </Button>
                </div>
              </div>
            );
          })}
        </Card>
      )}

      {loadMoreError && <p role="alert">{t("We couldn't load more sequences.")}</p>}
      {hasMore && <Button variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>{t("Load more sequences")}</Button>}

      <NewCadenceDialog
        aberto={createDialogOpen}
        onFechar={() => setCreateDialogOpen(false)}
        onCriar={async (name, tag) => {
          try {
            const created = await create(name, tag);
            router.push(`/app/cadencias/${created.id}`);
          } catch (error) {
            toast.error(error instanceof Error ? error.message : t("We couldn't create the sequence."));
          }
        }}
      />

      <AlertDialog open={pendingDeletion !== null} onOpenChange={(o) => !o && setPendingDeletion(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete this sequence?")}</AlertDialogTitle>
            <AlertDialogDescription>{pendingDeletion?.nome}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (pendingDeletion) {
                  try {
                    await remove(pendingDeletion.id);
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : t("We couldn't delete the sequence."));
                  }
                }
                setPendingDeletion(null);
              }}
            >
              {t("Delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function NewCadenceDialog({
  aberto: open,
  onFechar: onClose,
  onCriar: onCreate,
}: {
  aberto: boolean;
  onFechar: () => void;
  onCriar: (name: string, tag: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const tagFormatada = tag
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onCreate(name.trim(), tagFormatada);
            setName("");
            setTag("");
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{t("New sequence")}</DialogTitle>
            <DialogDescription>
              {t("Give it a name and say which segment it serves. You'll build the steps next.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="nome-nova">{t("Name")}</Label>
            <Input
              id="nome-nova"
              autoFocus
              value={name}
              placeholder={t("E.g.: Pulp and paper — first outreach")}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="tag-nova">{t("Segment (tag)")}</Label>
            <Input
              id="tag-nova"
              value={tag}
              placeholder={t("E.g.: Pulp and paper")}
              onChange={(e) => setTag(e.target.value)}
            />
            {tagFormatada && (
              <p className="text-xs text-text-muted">
                {t("Tag:")}{" "}
                <span className="rounded-sm bg-accent-soft px-1.5 py-0.5 font-mono text-accent">{tagFormatada}</span>
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim()} data-testid="criar-cadencia">
              {t("Create and build the steps")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

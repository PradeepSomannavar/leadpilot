"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/types";
import { PencilSimple, Trash } from "@/lib/ui/icons";
import { PreviaDaDefinicao } from "./PreviaDaDefinicao";
import { DialogoDeApagarModelo, type AlvoDoApagamento } from "./DialogoDeApagarModelo";
import { FormularioDaDefinicao, type CorpoDoModelo, type ModeloEmEdicao } from "./FormularioDaDefinicao";
import { apiClient } from "@/lib/api/client";
import { lerConteudo, paraFormulario } from "@/lib/channels/template-conteudo";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";

interface TemplatePartner {
  name: string;
  language: string;
  status: string;
  category: string | null;
  rejectedReason: string | null;
  syncedAt: string;
  components: unknown[];
}

const COLOR_OF_STATE: Record<string, string> = {
  APPROVED: "text-emerald-700 dark:text-emerald-400",
  PENDING: "text-amber-700 dark:text-amber-400",
  REJECTED: "text-destructive",
  PAUSED: "text-amber-700 dark:text-amber-400",
  DISABLED: "text-muted-foreground",
};

export function TemplatesParceiroClient({
  rota: route = "/api/v1/channels/partner/templates",
  gerenciar: manage = true,
}: {
  rota?: string;
  gerenciar?: boolean;
} = {}) {
  const tagOfLanguage = useTagDeIdioma();
  const t = useT();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<ModeloEmEdicao | null>(null);
  const [deleting, setDeleting] = useState<AlvoDoApagamento | null>(null);
  const form = useRef<HTMLDivElement>(null);

  const clearForm = () => {
    setCreating(false);
    setEditing(null);
  };

  const openEditing = (tpl: TemplatePartner) => {
    setEditing({
      name: tpl.name,
      language: tpl.language,
      category: tpl.category,
      components: tpl.components,
    });
    setCreating(true);
    requestAnimationFrame(() => form.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const list = useQuery({
    queryKey: ["partner-templates", route],
    queryFn: async () =>
      apiClient.get<{ data: { templates: TemplatePartner[] } }>(route),
  });

  const action = useMutation({
    mutationFn: async (bodyReq: CorpoDoModelo | { acao: "sincronizar" }) =>
      apiClient.post<{ data: { sincronizadas: number; total: number } }>(route, bodyReq),
    onSuccess: (r, bodyReqLocal) => {
      qc.invalidateQueries({ queryKey: ["partner-templates"] });
      qc.invalidateQueries({ queryKey: ["channel-templates"] });
      qc.invalidateQueries({ queryKey: ["followup-modelos-aprovados"] });
      toast.success(
        bodyReqLocal.acao === "editar"
          ? t("Template updated and submitted for review.")
          : `${r.data.sincronizadas} ${t("of")} ${r.data.total} ${t("synced.")}`,
      );
      clearForm();
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? t(e.message) : t("Couldn't reach the platform.")),
  });

  const deleteLocal = useMutation({
    mutationFn: async (v: { alvo: AlvoDoApagamento; confirmado: boolean }) =>
      apiClient.post<{ data: { sincronizadas: number; total: number } }>(route, {
        acao: "apagar",
        name: v.alvo.name,
        language: v.alvo.language,
        confirmado: v.confirmado,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["partner-templates"] });
      qc.invalidateQueries({ queryKey: ["channel-templates"] });
      qc.invalidateQueries({ queryKey: ["followup-modelos-aprovados"] });
      toast.success(t("Template deleted."));
      setDeleting(null);
      setOpen(null);
    },
    onError: (e: unknown, v) => {
      if (e instanceof ApiError && e.code === "template_in_use") {
        const usages = Array.isArray(e.details?.usos) ? (e.details.usos as string[]) : [];
        setDeleting({ ...v.alvo, usos: usages });
        return;
      }
      toast.error(e instanceof Error ? t(e.message) : t("Couldn't reach the platform."));
    },
  });

  const ofPartner = route === "/api/v1/channels/partner/templates";
  const connection = useQuery({
    queryKey: ["canal-parceiro-cabecalho"],
    enabled: ofPartner,
    queryFn: async () => {
      const r = await apiClient.get<{ data: { phone_number: string | null; account_id: string | null } }>(
        "/api/v1/channels/partner",
      );
      return r.data;
    },
  });
  const number = ofPartner ? (connection.data?.phone_number ?? null) : null;

  const templates = list.data?.data.templates ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {t(
            "What the platform approved for this number. This is where the message comes from when the 24h window closes.",
          )}
          {number !== null && (
            <>
              {" "}
              <strong className="text-foreground" data-testid="numero-dos-modelos">
                {number}
              </strong>
            </>
          )}
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => action.mutate({ acao: "sincronizar" })}
            disabled={action.isPending}
          >
            {action.isPending ? t("Syncing…") : t("Sync")}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => (creating ? clearForm() : setCreating(true))}
          >
            {creating ? t("Cancel") : t("Create template")}
          </Button>
        </div>
      </div>

      {creating && (
        <div ref={form}>
          <FormularioDaDefinicao
            key={editing ? `${editing.name}:${editing.language}` : "novo"}
            editando={editing}
            salvando={action.isPending}
            onEnviar={(bodyLocal) => action.mutate(bodyLocal)}
          />
        </div>
      )}

      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
      ) : templates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("No templates mirrored yet. Click")} <strong>{t("Sync")}</strong>{" "}
          {t("to bring in the ones that already exist on the platform.")}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {templates.map((tpl) => {
            const keyLocal = `${tpl.name}|${tpl.language}`;
            const c = lerConteudo(tpl.components);
            const f = paraFormulario(c);
            const expanded = open === keyLocal;
            return (
              <li key={keyLocal} className="px-3 py-2">
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : keyLocal)}
                  className="flex w-full flex-wrap items-center gap-2 text-left"
                  aria-expanded={expanded}
                >
                  <span className="break-all font-mono text-sm">{tpl.name}</span>
                  <span className="text-xs text-muted-foreground">{tpl.language}</span>
                  {tpl.category && (
                    <span className="rounded-md bg-muted px-1.5 text-[10px] uppercase text-muted-foreground">
                      {tpl.category}
                    </span>
                  )}
                  {c.variaveis > 0 && (
                    <span className="text-[10px] text-muted-foreground">
                      {c.variaveis} {t("value(s)")}
                    </span>
                  )}
                  <span
                    className={cn(
                      "ml-auto text-xs font-medium",
                      COLOR_OF_STATE[tpl.status?.toUpperCase()] ?? "text-muted-foreground",
                    )}
                  >
                    {tpl.status}
                  </span>
                </button>

                {tpl.rejectedReason && (
                  <p className="mt-1 text-[11px] text-destructive">{tpl.rejectedReason}</p>
                )}

                {expanded && (
                  <div className="mt-2 flex flex-col gap-2" data-modelo-aberto={tpl.name}>
                    {c.body ? (
                      <PreviaDaDefinicao
                        cabecalho={f.cabecalho}
                        midiaUrl={f.midiaUrl}
                        corpo={f.corpo}
                        rodape={f.rodape}
                        botoes={f.botoes}
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {t("No mirrored body — sync to bring in the content.")}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {manage && (
                        <>
                          <Button type="button" variant="outline" size="sm" onClick={() => openEditing(tpl)}>
                            <PencilSimple size={14} className="mr-1.5" aria-hidden />
                            {t("Edit")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="text-destructive hover:text-destructive"
                            onClick={() => setDeleting({ name: tpl.name, language: tpl.language, usos: null })}
                          >
                            <Trash size={14} className="mr-1.5" aria-hidden />
                            {t("Delete")}
                          </Button>
                        </>
                      )}
                      <span className="ml-auto text-[10px] text-muted-foreground">
                        {t("Synced on")} {new Date(tpl.syncedAt).toLocaleString(tagOfLanguage)}
                      </span>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <DialogoDeApagarModelo
        alvo={deleting}
        apagando={deleteLocal.isPending}
        onCancelar={() => setDeleting(null)}
        onConfirmar={(confirmed) => deleting && deleteLocal.mutate({ alvo: deleting, confirmado: confirmed })}
      />
    </div>
  );
}

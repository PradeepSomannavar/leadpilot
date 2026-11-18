"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import * as React from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { PuzzlePiece, UploadSimple, DownloadSimple, Trash, Info, PencilSimple, ArrowsClockwise } from "@/lib/ui/icons";
import { EditorDeSkill } from "./_components/EditorDeSkill";
import { usePermission } from "@/hooks/auth/AuthProvider";
import {
  useSkills,
  useInstallSkill,
  useUninstallSkill,
  useImportSkill,
  type SkillsState,
} from "@/hooks/ai/useSkills";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  initialState: SkillsState;
}

/**
 * Os agentes que NÃO recebem a skill `nome` (skills por agente, 9107): os que
 * escolheram as próprias skills e não a marcaram. Uma skill nova chega a todo
 * agente que usa "todas", mas não a estes — e o aviso de instalação diz quais.
 */
export function agentesSemASkill(
  nome: string,
  agentes: SkillsState["agentes_com_lista_propria"],
): string[] {
  return agentes.filter((a) => !a.skill_names.includes(nome)).map((a) => a.name);
}

function formatDate(iso: string, idioma: string): string {
  return new Date(iso).toLocaleString(idioma, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function SkillsClient({ initialState }: Props) {
  const tagDoIdioma = useTagDeIdioma();
  const t = useT();
  const { data } = useSkills(initialState);
  const installed = data?.installed ?? [];
  const catalog = data?.catalog ?? [];
  const agentesComListaPropria = data?.agentes_com_lista_propria ?? [];
  const canManage = usePermission("ai.skills.manage");

  const install = useInstallSkill();
  const uninstall = useUninstallSkill();
  const importSkill = useImportSkill();
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [pendingName, setPendingName] = React.useState<string | null>(null);
  const [editando, setEditando] = React.useState<string | null>(null);

  function handleInstall(name: string) {
    setPendingName(name);
    install.mutate(name, {
      onSuccess: () => {
        const deFora = agentesSemASkill(name, agentesComListaPropria);
        toast.success(
          deFora.length === 0
            ? `Skill "${name}" ${t("installed — it already applies to this organization's agents.")}`
            : `Skill "${name}" ${t("installed — it applies to the agents that use all skills. It does not reach these, which have their own list (select it on each one's screen):")} ${deFora.join(", ")}`,
        );
        setPendingName(null);
      },
      onError: (err) => {
        showApiError(err);
        setPendingName(null);
      },
    });
  }

  function handleUninstall(name: string) {
    setPendingName(name);
    uninstall.mutate(name, {
      onSuccess: () => {
        toast.success(`Skill "${name}" ${t("uninstalled.")}`);
        setPendingName(null);
      },
      onError: (err) => {
        showApiError(err);
        setPendingName(null);
      },
    });
  }

  // Catalogo publicou versão nova após a cópia da org: adotar re-faz o install
  // (POST /install), que aponta o ponteiro da org para a versão ATUAL de
  // plataforma numa cópia NOVA — a versão que a org tinha fica intacta no
  // histórico, a releitura carrega o texto novo.
  function handleAdotarVersao(name: string) {
    setPendingName(name);
    install.mutate(name, {
      onSuccess: () => {
        toast.success(t("New version adopted — your copy now uses the latest catalog version."));
        setPendingName(null);
      },
      onError: (err) => {
        showApiError(err);
        setPendingName(null);
      },
    });
  }

  function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    importSkill.mutate(file, {
      onSuccess: (res) => {
        toast.success(`Skill "${res.data.name}" ${t("sent and installed successfully.")}`);
      },
      onError: showApiError,
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{t("Installed skills")}</CardTitle>
              <CardDescription>
                {t(
                  "What your agents already know how to do beyond ordinary conversation — each skill only kicks in when the topic calls for it.",
                )}
              </CardDescription>
            </div>
            {canManage && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip"
                  className="hidden"
                  onChange={handleFileChosen}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={importSkill.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <UploadSimple /> {importSkill.isPending ? t("Sending…") : t("Upload skill (.zip)")}
                </Button>
              </>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {installed.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
              {t('No skills installed yet. Install a ready-made one from the catalog below or upload your own in "Upload skill (.zip)".')}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {installed.map((skill) => (
                <li
                  key={skill.name}
                  className="flex flex-col gap-1.5 rounded-md border border-border/60 p-3 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <PuzzlePiece className="text-accent" aria-hidden />
                    <span className="font-medium">{skill.name}</span>
                    <Badge variant={skill.source === "catalog" ? "info" : "neutral"} className="text-[10px]">
                      {skill.source === "catalog" ? t("from the catalog") : t("manual")}
                    </Badge>
                    <span className="ml-auto text-xs text-muted-foreground">
                      {t("updated on")} {formatDate(skill.updated_at, tagDoIdioma)}
                    </span>
                  </div>
                  {skill.description && <p className="text-text-muted">{skill.description}</p>}
                  {skill.versao_nova_catalogo && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent bg-accent-soft p-2.5 text-xs">
                      <span className="flex flex-col gap-1.5 text-text">
                        <span className="flex items-center gap-1.5">
                          <Info className="shrink-0" aria-hidden />
                          {t(
                            "There is a new version of this skill in the catalog. If you edited this copy, your changes stay only in the Version history: once you adopt it, the new catalog version becomes the active one. Review before adopting.",
                          )}
                        </span>
                        {skill.comparativo && skill.comparativo.mudou_em.length > 0 && (
                          <span className="flex flex-col gap-1 pl-6">
                            <span className="font-medium text-text">
                              {t("If you adopt the catalog version, this changes:")}
                            </span>
                            <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-text-muted">
                              {skill.comparativo.mudou_em.includes("descricao") && (
                                <span>• {t("Description")}</span>
                              )}
                              {skill.comparativo.mudou_em.includes("matcher") &&
                                (skill.comparativo.any_adicionadas.length > 0 ||
                                  skill.comparativo.any_removidas.length > 0) && (
                                  <span>
                                    • {t("Activation keywords")}:{" "}
                                    {skill.comparativo.any_adicionadas.length > 0 && (
                                      <span className="text-accent">+{skill.comparativo.any_adicionadas.join(", ")}</span>
                                    )}
                                    {skill.comparativo.any_adicionadas.length > 0 &&
                                      skill.comparativo.any_removidas.length > 0 && <span aria-hidden> </span>}
                                    {skill.comparativo.any_removidas.length > 0 && (
                                      <span className="text-destructive">−{skill.comparativo.any_removidas.join(", ")}</span>
                                    )}
                                  </span>
                                )}
                              {skill.comparativo.mudou_em.includes("matcher") &&
                                (skill.comparativo.tags_adicionadas.length > 0 ||
                                  skill.comparativo.tags_removidas.length > 0) && (
                                  <span>
                                    • {t("Activation tags")}:{" "}
                                    {skill.comparativo.tags_adicionadas.length > 0 && (
                                      <span className="text-accent">+{skill.comparativo.tags_adicionadas.join(", ")}</span>
                                    )}
                                    {skill.comparativo.tags_adicionadas.length > 0 &&
                                      skill.comparativo.tags_removidas.length > 0 && <span aria-hidden> </span>}
                                    {skill.comparativo.tags_removidas.length > 0 && (
                                      <span className="text-destructive">−{skill.comparativo.tags_removidas.join(", ")}</span>
                                    )}
                                  </span>
                                )}
                              {skill.comparativo.mudou_em.includes("corpo") && (
                                <span>
                                  • {t("Procedure (body)")}: +{skill.comparativo.linhas_adicionadas} −
                                  {skill.comparativo.linhas_removidas}
                                </span>
                              )}
                            </span>
                          </span>
                        )}
                      </span>
                      {canManage && (
                        <Button
                          size="sm"
                          disabled={install.isPending && pendingName === skill.name}
                          onClick={() => handleAdotarVersao(skill.name)}
                          className="w-full sm:w-auto"
                        >
                          <ArrowsClockwise />
                          {install.isPending && pendingName === skill.name ? t("Adopting…") : t("Adopt new version")}
                        </Button>
                      )}
                    </div>
                  )}
                  {canManage && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setEditando(skill.name)}
                        className="w-full sm:w-auto"
                      >
                        <PencilSimple /> {t("Edit")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={uninstall.isPending && pendingName === skill.name}
                        onClick={() => handleUninstall(skill.name)}
                        className="w-full sm:w-auto"
                      >
                        <Trash /> {t("Uninstall")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-start gap-2 rounded-md bg-accent-soft p-3 text-xs text-text-muted">
            <Info className="mt-0.5 shrink-0" aria-hidden />
            <p>
              {t(
                "Use Edit to adjust the text of an installed skill — each save creates a new version and the previous one stays in the history. You can also re-upload a .zip with the same name; your version then takes effect in place of the catalog's.",
              )}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("Catalog")}</CardTitle>
          <CardDescription>
            {t("Ready-made skills, maintained by the platform, available to install with one click.")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {catalog.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
              {t("No new skills in the catalog — you've already installed everything the platform currently offers.")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {catalog.map((skill) => (
                <li
                  key={skill.name}
                  className="flex flex-col gap-1.5 rounded-md border border-border/60 p-3 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <PuzzlePiece aria-hidden />
                    <span className="font-medium">{skill.name}</span>
                  </div>
                  {skill.description && <p className="text-text-muted">{skill.description}</p>}
                  {canManage && (
                    <div className="flex sm:justify-end">
                      <Button
                        size="sm"
                        disabled={install.isPending && pendingName === skill.name}
                        onClick={() => handleInstall(skill.name)}
                        className="w-full sm:w-auto"
                      >
                        <DownloadSimple />
                        {install.isPending && pendingName === skill.name ? t("Installing…") : t("Install")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {editando !== null && (
        <EditorDeSkill
          nome={editando}
          aberto
          aoMudarAberto={(aberto) => {
            if (!aberto) setEditando(null);
          }}
        />
      )}
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useSkill, useSalvarSkill, useSkillVersions, useRestaurarSkill } from "@/hooks/ai/useSkills";

/** Same limit as the backend (`MAX_SKILL_BODY_LINES` in lib/agent-engine/agent/skills.ts). */
const MAX_ROWS = 200;

interface Props {
  nome: string;
  aberto: boolean;
  aoMudarAberto: (isOpen: boolean) => void;
}

/** Count lines as the backend does (a trailing newline does not add an empty line). */
function countRows(text: string): number {
  const parts = text.split("\n");
  return parts[parts.length - 1] === "" ? parts.length - 1 : parts.length;
}

/** Commas and line breaks separate keywords; normalize and drop empty entries. */
function parseKeywords(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((k) => k.trim())
    .filter((k) => k !== "");
}

export function EditorDeSkill({ nome: displayName, aberto: isOpen, aoMudarAberto: onDialogOpenChange }: Props) {
  const t = useT();
  const languageTag = useTagDeIdioma();
  const skill = useSkill(isOpen ? displayName : null);
  const save = useSalvarSkill();
  const versions = useSkillVersions(isOpen ? displayName : null);
  const restore = useRestaurarSkill();

  const [draftDescription, setDescription] = useState("");
  const [keywords, setKeywords] = useState("");
  const [tagList, setTagList] = useState("");
  const [requestBody, setBody] = useState("");
  const [probe, setProbe] = useState<string[] | undefined>(undefined);

  useEffect(() => {
    const s = skill.data;
    if (!isOpen || !s) return;
    setDescription(s.description);
    setKeywords((s.matcher.any_keywords ?? []).join(", "));
    setTagList((s.matcher.any_tags ?? []).join(", "));
    setBody(s.body);
    setProbe(s.matcher.probe_keywords);
  }, [isOpen, skill.data]);

  const rows = countRows(requestBody);
  const exceedsCap = rows > MAX_ROWS;
  const fromPackage = skill.data?.tem_arquivos_do_pacote === true;
  const packageFiles = skill.data?.arquivos_do_pacote ?? [];

  function saveSkill() {
    const anyKeywords = parseKeywords(keywords);
    const anyTags = parseKeywords(tagList);
    if (draftDescription.trim() === "") {
      toast.error(t("The description is required."));
      return;
    }
    if (requestBody.trim() === "") {
      toast.error(t("The skill's body can't be empty."));
      return;
    }
    if (exceedsCap) {
      toast.error(`${t("Lines in the body")}: ${rows}/${MAX_ROWS}.`);
      return;
    }
    save.mutate(
      {
        name: displayName,
        body: {
          description: draftDescription.trim(),
          body: requestBody,
          matcher: {
            // A skill without keywords is valid (#4458): an empty matcher excludes it from automatic
            // routing; it is used only when the script invokes it by name.
            ...(anyKeywords.length > 0 ? { any_keywords: anyKeywords } : {}),
            ...(probe ? { probe_keywords: probe } : {}),
            ...(anyTags.length > 0 ? { any_tags: anyTags } : {}),
          },
        },
      },
      {
        onSuccess: () => {
          toast.success(`Skill "${displayName}" ${t("updated — it already applies to the agents that use this skill.")}`);
          onDialogOpenChange(false);
        },
        onError: (err) => showApiError(err),
      },
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={onDialogOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Edit skill")} “{displayName}”</DialogTitle>
          <DialogDescription>
            {t(
              "Saving creates a new version (the old one stays in the history). The body only enters the conversation when one of the keywords appears in the client's message, or when the conversation or the contact has one of the activation tags.",
            )}
          </DialogDescription>
        </DialogHeader>

        {skill.isLoading && <p className="text-sm text-muted-foreground">{t("Loading…")}</p>}
        {skill.isError && (
          <p className="text-sm text-destructive">{t("Could not load the skill.")}</p>
        )}

        {skill.isSuccess && (
          <div className="flex flex-col gap-4 py-2">
            {fromPackage && (
              <div className="flex flex-col gap-2 rounded-md border border-border/60 p-3 text-sm">
                <p className="text-muted-foreground">
                  {t(
                    "Package skill: description, keywords and body are editable. When saving, the new version inherits the package files — nothing is lost.",
                  )}
                </p>
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium">
                    {t("Package files (read-only)")}
                  </span>
                  <ul className="flex flex-col gap-0.5">
                    {packageFiles.map((path) => (
                      <li key={path} className="font-mono text-xs text-muted-foreground">
                        {path}
                      </li>
                    ))}
                  </ul>
                  <span className="text-xs text-muted-foreground">
                    {t(
                      "To add, replace or remove a file, build the package again and upload the .zip — this screen only saves text.",
                    )}
                  </span>
                </div>
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="skill-desc">{t("Description (appears in the agent's index)")}</Label>
              <Input
                id="skill-desc"
                value={draftDescription}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={500}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="skill-kw">{t("Activation keywords (separate with a comma)")}</Label>
              <Input
                id="skill-kw"
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                placeholder={t("consultation, hours, price")}
              />
              <p className="text-xs text-muted-foreground">
                {parseKeywords(keywords).length === 0
                  ? t(
                      "Without keywords, the skill never joins the conversation on its own — it only runs when the service script pulls it by name.",
                    )
                  : t("The skill loads when the client writes one of these words.")}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="skill-tags">{t("Tags that activate it (optional)")}</Label>
              <Input
                id="skill-tags"
                value={tagList}
                onChange={(e) => setTagList(e.target.value)}
                placeholder={t("dental, clinic")}
              />
              <p className="text-xs text-muted-foreground">
                {t(
                  "If the conversation or the contact has one of these tags, the skill is used even without the keyword.",
                )}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="skill-body">{t("Body (the procedure the agent follows)")}</Label>
                <span className={exceedsCap ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                  {rows}/{MAX_ROWS} {t("lines")}
                </span>
              </div>
              <Textarea
                id="skill-body"
                value={requestBody}
                onChange={(e) => setBody(e.target.value)}
                className="min-h-[320px] font-mono text-xs"
                spellCheck={false}
              />
            </div>

            <div className="flex flex-col gap-2 rounded-md border border-border/60 p-3">
              <Label>{t("Version history")}</Label>
              {versions.isLoading && (
                <p className="text-xs text-muted-foreground">{t("Loading…")}</p>
              )}
              {versions.data && versions.data.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {versions.data.map((v) => (
                    <li key={v.id} className="flex items-center justify-between gap-2 text-xs">
                      <span>
                        {new Date(v.created_at).toLocaleString(languageTag, {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        {v.atual ? ` — ${t("in use")}` : ""}
                      </span>
                      {!v.atual && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={restore.isPending}
                          onClick={() =>
                            restore.mutate(
                              { name: displayName, versionId: v.id },
                              {
                                onSuccess: () => toast.success(t("Version restored.")),
                                onError: (err) => showApiError(err),
                              },
                            )
                          }
                        >
                          {t("Restore")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onDialogOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            onClick={saveSkill}
            // `veioDePacote` is NOT part of this: package skill text can be
            // edited, and PUT carries the files forward into the new version (#2047).
            disabled={save.isPending || skill.isLoading || exceedsCap}
          >
            {save.isPending ? t("Saving…") : t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

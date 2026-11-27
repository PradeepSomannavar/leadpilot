"use client";

import { useT } from "@/hooks/i18n/useT";
import { useRef, useState } from "react";
import Link from "next/link";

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
import { ApiError } from "@/lib/api/types";
import {
  useImportFollowupFlow,
  type FollowupFlowPointerRow,
  type PendenciaDaImportacao,
} from "@/hooks/followup/useFollowupFlows";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
/** Editor route for this surface — the "Open flow" link after import. */
  baseHref: string;
}

/** Server limit (`TAMANHO_MAXIMO_DO_ARQUIVO`) — checked here to avoid uploading a file that will get a 413. */
const MAX_SIZE = 512 * 1024;

/** Copy for each issue. The code comes from the contract (`portabilidade.ts`); the message belongs to this UI. */
function pendingItemCopy(p: PendenciaDaImportacao, t: (text: string) => string): string {
  const where = p.no ? `«${p.no.label}»: ` : `${t("Trigger")}: `;
  const name = p.referencia ? ` (${p.referencia})` : "";
  switch (p.codigo) {
    case "etapa_remapeada":
      return where + t("the stage was linked to the stage with the same name in this account.") + name;
    case "etapa_nao_encontrada":
      return (
        where +
        t("the stage does not exist in this account. Choose the stage in the editor before publishing.") +
        name
      );
    case "modelo_remapeado":
      return (
        where + t("the message template was linked to the template with the same name in this account.") + name
      );
    case "modelo_nao_encontrado":
      return (
        where +
        t(
          "the message template does not exist in this account. Choose another one in the editor before publishing.",
        ) +
        name
      );
    case "modelo_reserva_removido":
      return where + t("the fallback template does not exist in this account and was removed.") + name;
    case "responsavel_trocado":
      return where + t("the task's assignee is not from this account; the task will go to the lead owner.");
    case "proximo_fluxo_remapeado":
      return where + t("the next flow was linked to the flow with the same name in this account.") + name;
    case "proximo_fluxo_removido":
      return (
        where + t("the next flow does not exist in this account; nothing starts when it finishes.") + name
      );
    case "gatilho_trocado_para_manual":
      return (
        where +
        t(
          "the trigger pointed to something that does not exist in this account and was reset to Manual. Choose the trigger before publishing.",
        ) +
        name
      );
    default:
      return where + p.codigo;
  }
}

export function ImportFlowDialog({ open, onOpenChange, baseHref }: Props) {
  const t = useT();
  const importFlow = useImportFollowupFlow();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [result, setResult] = useState<{
    flow: FollowupFlowPointerRow;
    pendencias: PendenciaDaImportacao[];
  } | null>(null);

  const clear = () => {
    setText("");
    setFileName(null);
    setName("");
    setError(null);
    setIssues([]);
    setResult(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const onChooseFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setError(null);
    setIssues([]);
    if (!file) return;
    if (file.size > MAX_SIZE) {
      setError(t("File too large for a flow (512 KB maximum)."));
      return;
    }
    setFileName(file.name);
    setText(await file.text());
  };

  const onImport = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIssues([]);
    let file: unknown;
    try {
      file = JSON.parse(text);
    } catch {
      setError(t("The content is not valid JSON. Use the file downloaded with «Export»."));
      return;
    }
    importFlow.mutate(
      { file, ...(name.trim() ? { name: name.trim() } : {}) },
      {
        onSuccess: (data) => setResult(data),
        onError: (err: unknown) => {
          setError(
            err instanceof Error && err.message
              ? t(err.message)
              : t("I couldn't import the flow. Try again."),
          );
          const list = err instanceof ApiError ? (err.details?.problemas as unknown) : undefined;
          setIssues(Array.isArray(list) ? list.map(String) : []);
        },
      },
    );
  };

  const blockers = result?.pendencias.filter((p) => p.bloqueia) ?? [];
  const warnings = result?.pendencias.filter((p) => !p.bloqueia) ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) clear();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Import flow")}</DialogTitle>
          <DialogDescription>
            {t(
              "Use a file downloaded with «Export», from this or another account. The flow comes in as a draft: nothing is sent until you review and publish it.",
            )}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4" data-testid="import-flow-result">
            <p className="text-sm">
              {t("Imported as a draft:")} <strong>{result.flow.name}</strong>
            </p>
            {blockers.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium text-error-fg">
                  {t("Fix before publishing:")}
                </p>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {blockers.map((p, i) => (
                    <li key={`b${i}`}>{pendingItemCopy(p, t)}</li>
                  ))}
                </ul>
              </div>
            )}
            {warnings.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">{t("Adjusted automatically:")}</p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-text-muted">
                  {warnings.map((p, i) => (
                    <li key={`a${i}`}>{pendingItemCopy(p, t)}</li>
                  ))}
                </ul>
              </div>
            )}
            {result.pendencias.length === 0 && (
              <p className="text-sm text-text-muted">
                {t(
                  "Every reference in the file exists in this account. Review the flow and publish it whenever you want.",
                )}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={clear}>
                {t("Import another")}
              </Button>
              <Button asChild>
                <Link href={`${baseHref}/${result.flow.id}`}>{t("Open the flow")}</Link>
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={onImport} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="import-flow-file">{t("Flow file (.json)")}</Label>
              <Input
                id="import-flow-file"
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void onChooseFile(e)}
              />
              {fileName && <p className="text-xs text-text-muted">{fileName}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="import-flow-text">{t("Or paste the file contents")}</Label>
              <Textarea
                id="import-flow-text"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setFileName(null);
                }}
                rows={6}
                className="font-mono text-xs"
                placeholder='{ "format": …, "version": 1, "flow": { … } }'
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="import-flow-name">{t("Name (optional)")}</Label>
              <Input
                id="import-flow-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("Leave blank to use the file's name")}
                maxLength={80}
              />
            </div>
            {error && (
              <div
                role="alert"
                data-testid="import-flow-error"
                className="space-y-1 text-sm text-error-fg"
              >
                <p>{error}</p>
                {issues.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5 font-mono text-xs">
                    {issues.map((row, i) => (
                      <li key={i}>{row}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={importFlow.isPending}
              >
                {t("Cancel")}
              </Button>
              <Button type="submit" disabled={importFlow.isPending || text.trim().length === 0}>
                {importFlow.isPending ? t("Importing…") : t("Import")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

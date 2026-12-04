"use client";

import { useT } from "@/hooks/i18n/useT";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  TIPOS_DE_FONTE,
  TIPO_DE_FONTE_POR_ID,
  aceitaArquivo,
  ePerguntaEResposta,
  ePreenchidoPorRotina,
  type TipoDeFonteId,
} from "@/lib/ai/rag/tipos-de-fonte";

// Os DOIS exemplos ficam em português de propósito. O de FAQ é obrigação:
const EXAMPLE_FAQ = `## Question: What's the delivery time?
## Answer: 2 to 3 business days after payment is confirmed.

## Question: Do you accept exchanges?
## Answer: Yes, within 30 days, with the product unused.`;

const EXAMPLE_DOCUMENT = `# Exchange policy

We accept exchanges within 30 days of delivery, with the product unused and in its original
packaging. Return shipping is on us when the defect is from the factory.`;

interface Props {
  aberto: boolean;
  onFechar: () => void;
  onCriado: () => void;
  podeIndexar: boolean;
}

export function NovoMaterialDialog({ aberto: openLocal, onFechar: onClose, onCriado: onCreated, podeIndexar: canIndex }: Props) {
  const t = useT();
  const [typeLocal, setType] = useState<TipoDeFonteId>("faq");
  const [nameLocal, setName] = useState("");
  const [content, setContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const inputFile = useRef<HTMLInputElement>(null);

  const meta = TIPO_DE_FONTE_POR_ID.get(typeLocal);
  const byRoutine = ePreenchidoPorRotina(typeLocal);

  function clear(): void {
    setName("");
    setContent("");
    setFile(null);
    if (inputFile.current) inputFile.current.value = "";
  }

  async function create(): Promise<void> {
    const nameClean = nameLocal.trim();
    if (nameClean.length < 2) {
      toast.error(t("Give the material a name — that's how you'll find it later."));
      return;
    }
    if (!file && content.trim().length === 0) {
      toast.error(t("Upload a file or paste the content."));
      return;
    }

    setSending(true);
    try {
      if (file) {
        const form = new FormData();
        form.append("file", file);
        form.append("name", nameClean);
        const res = await fetch("/api/v1/ai/knowledge/sources/upload", {
          method: "POST",
          body: form,
        });
        const json = (await res.json()) as { error?: { message?: string } };
        if (!res.ok) {
          toast.error(json.error?.message ? t(json.error.message) : t("I couldn't save the file."));
          return;
        }
      } else {
        await apiClient.post("/api/v1/ai/knowledge/sources", {
          source_type: typeLocal,
          name: nameClean,
          markdown_blob: content,
        });
      }

      toast.success(
        canIndex
          ? t("Material added. I'm preparing it — in a few moments the agent will know.")
          : t("Material registered. It stays waiting for an embedding key to be prepared."),
      );
      clear();
      onCreated();
      onClose();
    } catch (err) {
      showApiError(err);
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={openLocal} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Teach the agent something new")}</DialogTitle>
          <DialogDescription>
            {t("It checks this material before answering about your business.")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-4 overflow-y-auto pr-1">
          <div className="space-y-2">
            <Label>{t("What type of material this is")}</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="material-tipos">
              {TIPOS_DE_FONTE.map((tf) => {
                const routine = ePreenchidoPorRotina(tf.id);
                const marked = typeLocal === tf.id;
                return (
                  <button
                    key={tf.id}
                    type="button"
                    disabled={routine || sending}
                    onClick={() => setType(tf.id)}
                    data-testid={`material-tipo-${tf.id}`}
                    className={[
                      "rounded-lg border p-3 text-left text-sm transition",
                      marked ? "border-accent bg-accent/10" : "border-border hover:bg-surface",
                      routine ? "cursor-not-allowed opacity-50" : "",
                    ].join(" ")}
                  >
                    <span className="font-medium">{t(tf.rotulo)}</span>
                    <span className="mt-1 block text-xs text-text-muted">{t(tf.oQueE)}</span>
                  </button>
                );
              })}
            </div>
            {byRoutine && meta?.comoChega ? (
              <p className="text-xs text-text-muted">{t(meta.comoChega)}</p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="material-nome">{t("Material name")}</Label>
            <Input
              id="material-nome"
              data-testid="material-nome"
              placeholder={typeLocal === "faq" ? t("Store FAQ") : t("Exchange policy")}
              value={nameLocal}
              onChange={(e) => setName(e.target.value)}
              disabled={sending || byRoutine}
            />
          </div>

          {aceitaArquivo(typeLocal) ? (
            <div className="space-y-2">
              <Label htmlFor="material-arquivo">{t("File (optional)")}</Label>
              <Input
                id="material-arquivo"
                data-testid="material-arquivo"
                ref={inputFile}
                type="file"
                accept=".pdf,.md,.txt,.csv"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                disabled={sending}
              />
              <p className="text-xs text-text-muted">
                {t(
                  "PDF, Markdown, CSV, or text, up to 20 MB. A PDF made only of scanned images has no text at all to read — upload a version with selectable text. Excel spreadsheet? Save it as CSV first.",
                )}
              </p>
            </div>
          ) : null}

          {!byRoutine && !file ? (
            <div className="space-y-2">
              <Label htmlFor="material-conteudo">
                {aceitaArquivo(typeLocal) ? t("…or paste the text here") : t("Content")}
              </Label>
              <Textarea
                id="material-conteudo"
                data-testid="material-conteudo"
                rows={10}
                placeholder={ePerguntaEResposta(typeLocal) ? EXAMPLE_FAQ : EXAMPLE_DOCUMENT}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                disabled={sending}
              />
              {ePerguntaEResposta(typeLocal) ? (
                <p className="text-xs text-text-muted">
                  {t("One line")} <code>## Pergunta:</code> {t("and one")}{" "}
                  <code>## Resposta:</code> {t("per item, separated by a blank line.")}
                </p>
              ) : null}
            </div>
          ) : null}

          {!canIndex ? (
            <p className="text-xs text-warning-fg" data-testid="material-aviso-sem-chave">
              {t(
                "Without an embedding key, the material stays stored and waiting — the agent only gets to know it once the key is registered.",
              )}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={sending}>
            {t("Cancel")}
          </Button>
          <Button onClick={create} disabled={sending || byRoutine} data-testid="material-criar">
            {sending ? t("Saving…") : t("Add to the library")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

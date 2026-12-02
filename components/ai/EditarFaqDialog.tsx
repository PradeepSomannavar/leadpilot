"use client";

import { useT } from "@/hooks/i18n/useT";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { parseFaqMarkdown } from "@/lib/ai/rag/ingest/faq";

interface ItemOfFaq {
  question: string;
  answer: string;
  tags: string[];
  locale: string;
}

interface Props {
  sourceId: string;
  nome: string;
  aberto: boolean;
  onFechar: () => void;
  onSalvo: () => void;
}

function toMarkdown(itemsLocal: ItemOfFaq[]): string {
  return itemsLocal.map((i) => `## Question: ${i.question}
## Answer: ${i.answer}`).join("\n\n");
}

export function EditarFaqDialog({ sourceId, nome: name, aberto: openLocal, onFechar: onClose, onSalvo: onSaved }: Props) {
  const t = useT();
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!openLocal) return;
    let live = true;
    setLoading(true);
    apiClient
      .get<{ data: { items: ItemOfFaq[] } }>(`/api/v1/ai/knowledge/sources/${sourceId}`)
      .then((res) => {
        if (!live) return;
        setText(toMarkdown(res.data.items ?? []));
      })
      .catch((err) => {
        if (live) showApiError(err);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [openLocal, sourceId]);

  async function save(): Promise<void> {
    const itemsLocal2 = parseFaqMarkdown(text);
    if (itemsLocal2.length === 0) {
      // `## Pergunta:`/`## Resposta:` NÃO entram na tradução: são os marcadores
      // que `lib/ai/rag/ingest/faq.ts` casa por regex de língua fixa.
      toast.error(
        `${t("I couldn't find any question/answer pair. Use one line")} ## Question: ${t("and one")} ## Answer: ${t("per item.")}`,
      );
      return;
    }
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/ai/knowledge/sources/${sourceId}`, { items: itemsLocal2 });
      toast.success(t("Content saved. I'm preparing it again — it takes a few moments."));
      onSaved();
      onClose();
    } catch (err) {
      showApiError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={openLocal} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("Edit")} “{name}”
          </DialogTitle>
          <DialogDescription>
            {t(
              "What you save here replaces the current content, and the agent is prepared again.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          <Label htmlFor="faq-texto">{t("Content")}</Label>
          <Textarea
            id="faq-texto"
            data-testid="faq-editar-texto"
            rows={14}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={loading || saving}
          />
          <p className="text-xs text-text-muted">
            {t("One line")} <code>## Pergunta:</code> {t("and one")} <code>## Resposta:</code>{" "}
            {t("per item, separated by a blank line.")}
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("Cancel")}
          </Button>
          <Button
            onClick={save}
            disabled={loading || saving}
            data-testid="faq-editar-salvar"
          >
            {saving ? t("Saving…") : t("Save content")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

import { useT } from "@/hooks/i18n/useT";
import Link from "next/link";
import { useState } from "react";
import {
  BookOpen,
  FileText,
  HelpCircle,
  MessageSquare,
  Package,
  RefreshCw,
  Trash2,
} from "lucide-react";

import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SourceStatusBadge, deriveBadgeStatus } from "@/components/ai/SourceStatusBadge";
import { TrechosDoMaterialDialog } from "@/components/ai/TrechosDoMaterialDialog";
import { EditarFaqDialog } from "@/components/ai/EditarFaqDialog";
import {
  SOURCE_TYPE_BY_ID,
  canonicalizeSourceType,
  isQuestionAndAnswer,
} from "@/lib/ai/rag/tipos-de-fonte";
import type { SourceRow } from "@/hooks/ai/useKnowledgeSources";

const ICON_BY_TYPE: Record<string, typeof HelpCircle> = {
  faq: HelpCircle,
  documento: FileText,
  conversas: MessageSquare,
  catalogo: Package,
};

interface Props {
  source: SourceRow;
  usadoPor: string[];
  href?: string;
  onReindex: () => void;
  onArquivar: () => void;
  onMudou: () => void;
  isReindexing?: boolean;
}

function formatRelative(
  iso: string | null,
  tagOfLanguage: string,
  t: (text: string) => string = (textLocal) => textLocal,
): string {
  if (!iso) return t("never");
  const then = new Date(iso).getTime();
  const diffSec = Math.floor((Date.now() - then) / 1000);
  if (diffSec < 60) return t("just now");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} d ago`;
  return new Date(iso).toLocaleDateString(tagOfLanguage);
}

export function KnowledgeSourceCard({
  source,
  usadoPor: usedBy,
  href,
  onReindex,
  onArquivar: onArchive,
  onMudou: onChanged,
  isReindexing,
}: Props) {
  const t = useT();
  const tagOfLanguageLocal = useTagDeIdioma();
  const [viewingExcerpts, setViewingExcerpts] = useState(false);
  const [editing, setEditing] = useState(false);

  const typeLocal = canonicalizeSourceType(source.source_type) ?? "faq";
  const meta = SOURCE_TYPE_BY_ID.get(typeLocal);
  const Icon = ICON_BY_TYPE[typeLocal] ?? BookOpen;

  const derived = deriveBadgeStatus(source);
  const archived = derived === "archived";
  const showsError =
    (derived === "failed" || derived === "sem_credencial") && source.last_index_error;
  const hasExcerpts = (source.chunks_count ?? 0) > 0;

  return (
    <Card className="flex h-full flex-col" data-testid={`material-${source.id}`}>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <Icon className="h-5 w-5 shrink-0 text-accent" aria-hidden />
            <CardTitle className="text-base">
              {href ? (
                <Link
                  href={href}
                  className="hover:text-accent focus-visible:underline"
                  data-testid={`material-abrir-nome-${source.id}`}
                >
                  {source.name}
                </Link>
              ) : (
                source.name
              )}
            </CardTitle>
          </div>
          <SourceStatusBadge source={source} />
        </div>
        <p className="text-sm text-text-muted">
          {meta?.rotulo ? t(meta.rotulo) : source.source_type}
        </p>
      </CardHeader>

      <CardContent className="flex-1 space-y-2 text-sm">
        <div className="flex items-baseline justify-between">
          <span className="text-text-muted">{t("Prepared")}</span>
          <span>{formatRelative(source.last_indexed_at, tagOfLanguageLocal, t)}</span>
        </div>
        <div className="flex items-baseline justify-between">
          <span className="text-text-muted">{t("Snippets the agent finds")}</span>
          <span data-testid={`material-trechos-${source.id}`}>{source.chunks_count ?? 0}</span>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-text-muted">{t("Looked up by")}</span>
          <span className="text-right">
            {usedBy.length === 0 ? (
              <span className="text-warning-fg" data-testid={`material-orfao-${source.id}`}>
                {t("no assistant yet")}
              </span>
            ) : (
              usedBy.join(", ")
            )}
          </span>
        </div>

        {showsError ? (
          <details className="rounded-md border border-error-bg bg-error-bg/30 p-2 text-xs text-error-fg">
            <summary className="cursor-pointer font-medium">{t("Why it wasn't included")}</summary>
            <p className="mt-1 whitespace-pre-wrap break-words">{source.last_index_error}</p>
          </details>
        ) : null}
      </CardContent>

      <CardFooter className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={archived || isReindexing}
          onClick={onReindex}
          data-testid={`material-reindexar-${source.id}`}
        >
          <RefreshCw
            className={`mr-2 h-3.5 w-3.5 ${isReindexing ? "animate-spin" : ""}`}
            aria-hidden
          />
          {isReindexing ? t("Preparing…") : t("Prepare again")}
        </Button>

        {href ? (
          <Button variant="ghost" size="sm" asChild>
            <Link href={href} data-testid={`material-abrir-${source.id}`}>
              <FileText className="mr-2 h-3.5 w-3.5" aria-hidden />
              {t("Read the material")}
            </Link>
          </Button>
        ) : null}

        {hasExcerpts ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setViewingExcerpts(true)}
              data-testid={`material-ver-${source.id}`}
            >
              {t("See what it learned")}
            </Button>
            {viewingExcerpts ? (
              <TrechosDoMaterialDialog
                sourceId={source.id}
                nome={source.name}
                aberto
                onFechar={() => setViewingExcerpts(false)}
              />
            ) : null}
          </>
        ) : null}

        {isQuestionAndAnswer(typeLocal) && !archived ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditing(true)}
              data-testid={`material-editar-${source.id}`}
            >
              {t("Edit content")}
            </Button>
            {editing ? (
              <EditarFaqDialog
                sourceId={source.id}
                nome={source.name}
                aberto
                onFechar={() => setEditing(false)}
                onSalvo={onChanged}
              />
            ) : null}
          </>
        ) : null}

        {!archived ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={onArchive}
            data-testid={`material-arquivar-${source.id}`}
          >
            <Trash2 className="mr-2 h-3.5 w-3.5" aria-hidden />
            {t("Archive")}
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}

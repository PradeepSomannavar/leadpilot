"use client";

import { useT } from "@/hooks/i18n/useT";
import type { Lead } from "@/lib/types/leads";
import { Paperclip } from "@/lib/ui/icons";

interface Props {
  lead: Pick<Lead, "anexos">;
}

export function ArquivosNoCard({ lead }: Props) {
  const t = useT();
  const blocks = lead.anexos ?? [];
  if (blocks.length === 0) return null;

  return (
    <div className="mt-1 space-y-1 text-xs text-text-muted" data-testid="arquivos-no-card">
      {blocks.map((block) => {
        const count = `${block.total} ${block.total === 1 ? t("file") : t("files")}`;
        const description = `${block.rotulo}: ${count}`;
        const remainingItems = block.total - block.arquivos.length;

        return (
          <div
            key={block.campo}
            data-testid={`arquivos-do-campo-${block.campo}`}
            className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1"
          >
            <span
              role="img"
              aria-label={description}
              title={description}
              className="inline-flex shrink-0 items-center gap-1 tabular-nums text-text"
            >
              <Paperclip size={12} aria-hidden />
              {block.total}
            </span>
            <span className="shrink-0 truncate">{block.rotulo}</span>
            {block.total === 0 ? (
              <span className="truncate text-text-muted">{t("No files attached")}</span>
            ) : (
              <span className="flex min-w-0 flex-wrap gap-1">
                {block.arquivos.map((file) => (
                  <a
                    key={file.id}
                    href={file.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={file.nome}
                    aria-label={`${t("Open file")}: ${file.nome}`}
                    onClick={(e) => e.stopPropagation()}
                    className="max-w-[10rem] truncate rounded-md border border-border px-1.5 py-0.5 text-[11px] leading-4 text-text-muted hover:border-accent hover:text-accent"
                  >
                    {file.nome}
                  </a>
                ))}
                {remainingItems > 0 && (
                  <span
                    className="text-[11px] leading-4"
                    title={`${block.total} ${t("files")}`}
                  >
                    +{remainingItems}
                  </span>
                )}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

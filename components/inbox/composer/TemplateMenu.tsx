"use client";
import { useT } from "@/hooks/i18n/useT";
import type { GrupoDeRespostas, MessageTemplate } from "@/hooks/inbox/useMessageTemplates";
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";
import { grupoDaResposta } from "@/lib/templates/grupos";

export function resolveSlash(text: string): { open: boolean; query: string } {
  if (!text.startsWith("/")) return { open: false, query: "" };
  const rest = text.slice(1);
  if (/\s/.test(rest)) return { open: false, query: "" };
  return { open: true, query: rest };
}

export function filtrarRespostas(
  templates: readonly MessageTemplate[],
  query: string,
  groups: readonly GrupoDeRespostas[] = [],
): MessageTemplate[] {
  const q = termWithoutAccents(query.trim());
  if (!q) return [...templates];
  return templates.filter((template) => {
    if (termWithoutAccents(template.title).includes(q)) return true;
    if (termWithoutAccents(template.shortcut ?? "").includes(q)) return true;
    const group = grupoDaResposta(template, groups);
    return group ? termWithoutAccents(group.name).includes(q) : false;
  });
}

interface Props {
  open: boolean;
  query: string;
  templates: MessageTemplate[];
  grupos?: GrupoDeRespostas[] | null;
  onPick: (t: MessageTemplate) => void;
  onClose: () => void;
}

export function TemplateMenu({ open, query, templates, grupos: groupsLocal = [], onPick, onClose: _onClose }: Props) {
  const t = useT();
  if (!open) return null;
  const filtered = filtrarRespostas(templates, query, groupsLocal ?? []);
  return (
    <div
      className="absolute bottom-14 left-3 z-20 max-h-64 w-80 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
      role="listbox"
      aria-label={t("Script templates")}
    >
      {filtered.length === 0 ? (
        <div className="px-3 py-2 text-xs text-muted-foreground">{t("No templates. Create one in Settings.")}</div>
      ) : (
        filtered.map((tpl) => {
          const groupLocal = grupoDaResposta(tpl, groupsLocal);
          return (
            <button
              key={tpl.id}
              type="button"
              className="flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-muted"
              onClick={() => onPick(tpl)}
            >
              <span className="flex w-full items-baseline justify-between gap-2">
                <span className="text-sm font-medium">{tpl.title}</span>
                {groupLocal && (
                  <span
                    data-grupo-da-resposta={groupLocal.id}
                    className="shrink-0 text-[11px] text-muted-foreground"
                  >
                    {groupLocal.name}
                  </span>
                )}
              </span>
              <span className="line-clamp-1 text-xs text-muted-foreground">{tpl.body}</span>
            </button>
          );
        })
      )}
    </div>
  );
}

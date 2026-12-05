"use client";
import { useT } from "@/hooks/i18n/useT";
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";
import { rotuloDoMembro, type Tradutor } from "@/lib/users/rotulo-do-atendente";
import { cn } from "@/lib/utils";

export interface MembroDeMencao {
  user_id: string;
  full_name: string | null;
}

export interface OpcaoDeMencao {
  membro: MembroDeMencao;
  rotulo: string;
}

export function resolverMencao(text: string, caret: number): { start: number; query: string } | null {
  const pos = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, pos);
  const trigger = /(?:^|[\s([{])@([\p{L}\p{N}._-]*)$/u.exec(before);
  if (!trigger) return null;
  return { start: before.length - (trigger[1] ?? "").length - 1, query: trigger[1] ?? "" };
}

export function opcoesDeMencao(
  members: readonly MembroDeMencao[],
  query: string,
  t: Tradutor,
): OpcaoDeMencao[] {
  const q = termWithoutAccents(query.trim());
  return members
    .map((member) => ({
      membro: member,
      rotulo: rotuloDoMembro(member, t),
    }))
    .filter((option) => termWithoutAccents(option.rotulo).includes(q));
}

interface Props {
  open: boolean;
  opcoes: OpcaoDeMencao[];
  indice: number;
  onPick: (optionLocal: OpcaoDeMencao) => void;
}

export function MentionMenu({ open, opcoes: options, indice: index, onPick }: Props) {
  const t = useT();
  if (!open) return null;
  return (
    <div
      role="listbox"
      aria-label={t("Agents to mention")}
      className="absolute bottom-14 left-3 z-30 max-h-64 w-72 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
    >
      {options.length === 0 ? (
        <div className="px-3 py-2 text-xs text-muted-foreground">{t("No agent found.")}</div>
      ) : (
        options.map((optionLocal2, i) => (
          <button
            key={optionLocal2.membro.user_id}
            type="button"
            role="option"
            aria-selected={i === index}
            className={cn(
              "flex w-full items-center rounded-md px-3 py-2 text-left text-sm hover:bg-muted",
              i === index && "bg-muted",
            )}
            onClick={() => onPick(optionLocal2)}
          >
            <span className="truncate font-medium">{optionLocal2.rotulo}</span>
          </button>
        ))
      )}
    </div>
  );
}

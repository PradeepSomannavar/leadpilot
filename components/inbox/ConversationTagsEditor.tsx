"use client";
import { useState, Fragment } from "react";
import { useT } from "@/hooks/i18n/useT";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { PontoDaEtiqueta } from "@/components/tags/PontoDaEtiqueta";
import { SeletorDeCorDaEtiqueta } from "@/components/tags/SeletorDeCorDaEtiqueta";
import { DialogoDeNovaEtiqueta } from "@/components/tags/DialogoDeNovaEtiqueta";
import { useCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { chaveDaEtiqueta } from "@/lib/tags/cor-da-etiqueta";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK } from "@/lib/auth/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X, Plus } from "@/lib/ui/icons";
import {
  useUpdateConversationTags,
  useConversationTagVocabulary,
} from "@/hooks/inbox/useConversationTags";
import { useDefinirCorDaEtiqueta } from "@/hooks/tags/useDefinirCorDaEtiqueta";
import { sugestoesDeEtiqueta, etiquetaParaGravar, opcaoDeCriar } from "@/lib/contacts/etiquetas";

interface Props {
  conversationId: string;
  orgId: string;
  tags: string[];
}

export function ConversationTagsEditor({ conversationId, orgId, tags }: Props) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const mutation = useUpdateConversationTags();
  const { definirCor: setColorLocal } = useDefinirCorDaEtiqueta();
  const { data: vocabulary, isError: errorInVocabulary } = useConversationTagVocabulary(orgId);
  const { data: found, isError: errorInSearch } = useConversationTagVocabulary(orgId, draft.trim());
  const vocabularyError = errorInVocabulary || errorInSearch;
  const colors = useCoresDasEtiquetas();
  const [suggestion, setSuggestion] = useState<{ tag: string; corInicial: string | null } | null>(null);
  const { activeOrg } = useAuth();
  const canSetColor =
    !!activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  const known = [
    ...new Set([...(vocabulary ?? []), ...(draft.trim() ? (found ?? []) : [])]),
  ];

  function apply(next: string[]) {
    mutation.mutate({ conversation_id: conversationId, tags: next });
  }

  function create(raw: string, chosen: string | null): string | null {
    const tag = etiquetaParaGravar({ conhecidas: known, selecionadas: tags, digitado: raw });
    if (!tag || tags.length >= 20) return null;
    apply([...tags, tag]);
    if (chosen) void setColorLocal(tag, chosen);
    return tag;
  }

  function add(raw: string) {
    if (create(raw, color)) {
      setDraft("");
      setColor(null);
    }
  }

  function remove(tag: string) {
    apply(tags.filter((v) => v !== tag));
  }

  const suggestions = sugestoesDeEtiqueta({
    conhecidas: known,
    selecionadas: tags,
    digitado: draft,
  });

  const newLocal = opcaoDeCriar({ conhecidas: known, selecionadas: tags, digitado: draft });

  return (
    <section>
      <h3 className="text-xs font-semibold text-text">
        {t("Conversation tags")}
      </h3>

      <div className="mt-2 flex flex-wrap gap-1">
        {tags.length > 0 ? (
          tags.map((tag) => (
            <Fragment key={tag}>
              <ChipDeEtiqueta tag={tag} className="h-5 gap-1 px-1.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => remove(tag)}
                  disabled={mutation.isPending}
                  aria-label={`${t("Remove tag")} ${tag}`}
                  className="rounded-sm hover:text-destructive"
                >
                  <X size={10} weight="bold" aria-hidden />
                </button>
              </ChipDeEtiqueta>
              <SeletorDeCorDaEtiqueta
                cor={colors[chaveDaEtiqueta(tag)] ?? null}
                onChange={(tone) => void setColorLocal(tag, tone)}
                tag={tag}
                rotulo={`${t("Tag color")} ${tag}`}
                disabled={mutation.isPending}
              />
            </Fragment>
          ))
        ) : (
          <span className="text-xs text-muted-foreground">{t("No tags.")}</span>
        )}
      </div>

      <div className="mt-2 flex gap-1">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(draft);
            }
          }}
          placeholder={t("New tag…")}
          maxLength={40}
          disabled={mutation.isPending || tags.length >= 20}
          className="h-7 text-xs"
          aria-label={t("Add tag to conversation")}
        />
        <SeletorDeCorDaEtiqueta
          cor={color}
          onChange={setColor}
          tag={draft.trim() || undefined}
          disabled={mutation.isPending || tags.length >= 20}
        />
        <Button
          size="sm"
          variant="outline"
          className="h-11 min-w-11 px-2 lg:h-7 lg:min-w-0"
          onClick={() => add(draft)}
          disabled={mutation.isPending || !draft.trim() || tags.length >= 20}
          aria-label={t("Add tag")}
        >
          <Plus size={12} weight="regular" aria-hidden />
        </Button>
      </div>

      {vocabularyError && <p role="alert" className="text-xs text-destructive">{t("We couldn't load the tags.")}</p>}
      {(suggestions.length > 0 || newLocal !== null) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {suggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() =>
                canSetColor
                  ? setSuggestion({ tag, corInicial: colors[chaveDaEtiqueta(tag)] ?? null })
                  : add(tag)
              }
              disabled={mutation.isPending || tags.length >= 20}
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:border-solid hover:text-foreground disabled:opacity-50"
            >
              <PontoDaEtiqueta tag={tag} />
              + {tag}
            </button>
          ))}
          {newLocal !== null && (
            <button
              type="button"
              onClick={() => add(draft)}
              disabled={mutation.isPending || tags.length >= 20}
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:border-solid hover:text-foreground disabled:opacity-50"
            >
              {t("Create")} «{newLocal}»
            </button>
          )}
        </div>
      )}

      {suggestion ? (
        <DialogoDeNovaEtiqueta
          tag={suggestion.tag}
          corInicial={suggestion.corInicial}
          onFechar={() => setSuggestion(null)}
          onConfirmar={(toneLocal) => {
            const stored = create(suggestion.tag, null);
            if (stored && toneLocal !== suggestion.corInicial) void setColorLocal(stored, toneLocal);
            setSuggestion(null);
          }}
          disabled={mutation.isPending}
        />
      ) : null}
    </section>
  );
}

"use client";
import { useState, Fragment } from "react";
import { useT } from "@/hooks/i18n/useT";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { PontoDaEtiqueta } from "@/components/tags/PontoDaEtiqueta";
import { SeletorDeCorDaEtiqueta } from "@/components/tags/SeletorDeCorDaEtiqueta";
import { DialogoDeNovaEtiqueta } from "@/components/tags/DialogoDeNovaEtiqueta";
import { useCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X, Plus } from "@/lib/ui/icons";
import { useUpdateContact } from "@/hooks/contacts/useUpdateContact";
import { useEditLead } from "@/hooks/kanban/useUpdateLead";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { useDefinirCorDaEtiqueta } from "@/hooks/tags/useDefinirCorDaEtiqueta";
import { chaveDaEtiqueta } from "@/lib/tags/cor-da-etiqueta";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK } from "@/lib/auth/types";
import { sugestoesDeEtiqueta, etiquetaParaGravar, opcaoDeCriar } from "@/lib/contacts/etiquetas";
import {
  normalizarTags,
  TAMANHO_MAXIMO_DA_TAG,
} from "@/lib/contacts/tag-normalizada";

type TargetOfEditor =
  | {
      entityType?: "contact";
    }
  | {
      entityType: "lead";
      pipelineId: string;
    };

type Props = {
  entityId: string;
  orgId: string;
  tags: string[];
} & TargetOfEditor;

export function ContactTagsEditor(props: Props) {
  const { entityId, orgId, tags } = props;
  const t = useT();
  const [draft, setDraft] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const inDeal = props.entityType === "lead";
  const ofPerson = useUpdateContact(inDeal ? "" : entityId);
  const ofDeal = useEditLead(inDeal ? props.pipelineId : "");
  const pending = ofPerson.isPending || ofDeal.isPending;
  const labelEmpty = inDeal ? t("No tags on the deal.") : t("No tags on the contact.");
  const labelField = inDeal ? t("Add tag to the deal") : t("Add tag to contact");
  const { definirCor: setColorLocal } = useDefinirCorDaEtiqueta();
  const { data: vocabulary, isError: errorInVocabulary } = useContactTagVocabulary(orgId);
  const { data: found, isError: errorInSearch } = useContactTagVocabulary(orgId, draft.trim());
  const vocabularyError = errorInVocabulary || errorInSearch;
  const colors = useCoresDasEtiquetas();
  const [suggestion, setSuggestion] = useState<{ tag: string; corInicial: string | null } | null>(null);
  const { activeOrg } = useAuth();
  const canSetColor =
    !!activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  function apply(next: string[]) {
    if (inDeal) {
      ofDeal.mutate({ leadId: entityId, patch: { tags: next } });
      return;
    }
    ofPerson.mutate({ tags: next });
  }

  const known = normalizarTags([
    ...(vocabulary ?? []),
    ...(draft.trim() ? (found ?? []) : []),
  ]);
  const suggestions = sugestoesDeEtiqueta({
    conhecidas: known,
    selecionadas: tags,
    digitado: draft,
  });

  const newLocal = opcaoDeCriar({ conhecidas: known, selecionadas: tags, digitado: draft });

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

  return (
    <div className="mt-2 space-y-2 rounded-md border border-border p-2">
      <div className="flex flex-wrap gap-1">
        {tags.length > 0 ? (
          tags.map((tag) => (
            <Fragment key={tag}>
              <ChipDeEtiqueta tag={tag} className="h-5 gap-1 px-1.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => remove(tag)}
                  disabled={pending}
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
                disabled={pending}
              />
            </Fragment>
          ))
        ) : (
          <span className="text-xs text-muted-foreground">{labelEmpty}</span>
        )}
      </div>

      <div className="flex gap-1">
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
          maxLength={TAMANHO_MAXIMO_DA_TAG}
          disabled={pending || tags.length >= 20}
          className="h-7 text-xs"
          aria-label={labelField}
        />
        <SeletorDeCorDaEtiqueta
          cor={color}
          onChange={setColor}
          tag={draft.trim() || undefined}
          disabled={pending || tags.length >= 20}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-11 min-w-11 px-2 lg:h-7 lg:min-w-0"
          onClick={() => add(draft)}
          disabled={pending || !draft.trim() || tags.length >= 20}
          aria-label={t("Add tag")}
        >
          <Plus size={12} weight="regular" aria-hidden />
        </Button>
      </div>

      {vocabularyError && <p role="alert" className="text-xs text-destructive">{t("We couldn't load the tags.")}</p>}
      {(suggestions.length > 0 || newLocal !== null) && (
        <div className="flex flex-wrap gap-1">
          {suggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() =>
                canSetColor
                  ? setSuggestion({ tag, corInicial: colors[chaveDaEtiqueta(tag)] ?? null })
                  : add(tag)
              }
              disabled={pending || tags.length >= 20}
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
              disabled={pending || tags.length >= 20}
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
          disabled={pending}
        />
      ) : null}
    </div>
  );
}

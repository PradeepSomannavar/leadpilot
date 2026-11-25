"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CampoComVariaveis } from "@/components/variaveis/CampoComVariaveis";
import type { FonteDeVariavel, VariaveisDoModelo } from "@/lib/channels/meta/variaveis-do-fluxo";
import { actionConfigSchema, MAX_VARIACOES_DO_PASSO } from "@/lib/followup/graph-schema";
import type { VariavelDoModelo } from "@/lib/followup/modelos-aprovados";
import { MODOS_DA_ACAO, opcoes, type ModoDaAcao } from "@/lib/followup/vocabulario";
import { camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";
import { Plus, Trash } from "@/lib/ui/icons";
import { eCuringa, variavelDoCatalogo, variaveisDe } from "@/lib/variaveis/catalogo";
import { usePipelines } from "@/hooks/webhooks/useWebhookSources";
import { useMessageTemplates } from "@/hooks/inbox/useMessageTemplates";
import { useModelosAprovadosDoFluxo } from "@/hooks/followup/useModelosAprovadosDoFluxo";
import { useT } from "@/hooks/i18n/useT";

import type { ConfigOf } from "./shared";

/**
 * The model selector, replacing the two `<Input>` fields that required a
 * manually pasted UUID.
 */
function ModelSelector({
  id,
  valor: value,
  onChange,
  permiteVazio: allowEmpty,
  soAprovados: approvedOnly,
}: {
  id: string;
  valor: string;
  onChange: (templateId: string) => void;
  permiteVazio: boolean;
  soAprovados: boolean;
}) {
  const t = useT();
  const approvedTexts = useMessageTemplates();
  const approved = useModelosAprovadosDoFluxo();
  const ready = approvedOnly ? [] : (approvedTexts.data ?? []);
// The AI fallback has no variable map: only a model without variables works for it.
  const fromChannel = (approved.data ?? []).filter((m) => !approvedOnly || m.variaveis.length === 0);

// Follow-up to #3056: a saved ID absent from every list (a flow imported from
// another account, or a deleted model) left the selector BLANK, with no …
  const listsRead = (approvedOnly || approvedTexts.isSuccess) && approved.isSuccess;
  const indisponivel = listsRead && value !== "" && !ready.some((m) => m.id === value) && !fromChannel.some((m) => m.id === value);
  const warning = indisponivel && (
    <p role="alert" className="text-xs text-warning-fg">
      {t("The template that was here isn't available in this account. Choose a template for this step.")}
    </p>
  );

  if ((!approvedOnly && approvedTexts.isLoading) || approved.isLoading) {
    return <p className="text-xs text-text-muted">{t("Loading your templates…")}</p>;
  }
  if ((approvedOnly || approvedTexts.isError) && approved.isError) {
    return (
      <p className="text-xs text-error-fg">
        {t("I couldn't load your message templates. Reload the page.")}
      </p>
    );
  }
// The fallback is OPTIONAL: without an approved model, keep the selector with
// "None" and explain what is missing — replacing it with a message would hide the field …
  if (!approvedOnly && ready.length === 0 && fromChannel.length === 0) {
    return (
      <div className="space-y-2">
        {warning}
        <p className="text-xs text-text-muted">
          {t("You don't have any message templates yet. Create one in Settings → Templates and it'll show up here.")}
        </p>
      </div>
    );
  }

  const NO_MODEL = "__nenhum__";
  const selected = fromChannel.find((m) => m.id === value);
  return (
    <div className="space-y-2">
      <Select
        value={indisponivel ? "" : value === "" ? NO_MODEL : value}
        onValueChange={(v) => onChange(v === NO_MODEL ? "" : v)}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder={t("Choose a template")} />
        </SelectTrigger>
        <SelectContent>
          {allowEmpty && <SelectItem value={NO_MODEL}>{t("None")}</SelectItem>}
          {ready.length > 0 && (
            <SelectGroup>
              <SelectLabel>{t("Ready-made texts")}</SelectLabel>
              {ready.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.title}
                </SelectItem>
              ))}
            </SelectGroup>
          )}
          {fromChannel.length > 0 && (
            <SelectGroup>
              <SelectLabel>{t("Approved on WhatsApp")}</SelectLabel>
              {fromChannel.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name} ({m.language})
                </SelectItem>
              ))}
            </SelectGroup>
          )}
        </SelectContent>
      </Select>
      {warning}
      {selected && <p className="whitespace-pre-line text-xs text-text-muted">{selected.texto}</p>}
      {approvedOnly && fromChannel.length === 0 && (
        <p className="text-xs text-text-muted">
          {t("No WhatsApp-approved templates yet. Create one in Connections → Templates and it'll show up here once approved.")}
        </p>
      )}
    </div>
  );
}

const SOURCE_NAME = "__contact_name__";
const SOURCE_FIRST_NAME = "__contact_first_name__";
const SOURCE_FREEFORM = "__livre__";
/**
 * The new source (#3687): a CATALOG name resolved by the single resolver.
 * The three existing sources remain valid — saved values do not change.
 */
const SOURCE_VARIABLE = "__variavel__";

/**
 * The CLOSED set of variables the flow can fill (`nome`, `primeiro_nome`).
 * `lead.*` is intentionally excluded:
 */
const SYSTEM_VARIABLES = variaveisDe("fluxo").filter((name) => !eCuringa(name));

/** Belongs to this ACTION, not the CRM: the follow-up loop counts attempts. */
const FOLLOWUP_SHORTCUTS = [
  { chave: "volta", rotulo: "Round number", grupo: "acao" as const },
  { chave: "voltas", rotulo: "Total rounds", grupo: "acao" as const },
];

/**
 * Source of each approved template variable: contact name or deal field.
 * The value is read at send time;
 */
function VariableMap({
  variaveis: variables,
  valor: value,
  onChange,
}: {
  variaveis: VariavelDoModelo[];
  valor: VariaveisDoModelo;
  onChange: (next: VariaveisDoModelo) => void;
}) {
  const t = useT();
  const pipelines = usePipelines();
// Deal fields only: sending reads `crm_leads.custom_fields`, while contact
// fields live in `contacts.custom_fields` — selecting one would skip the …
  const fields = (pipelines.data?.data ?? []).flatMap((p) =>
    camposPorEscopo(camposDoFunil(p.settings), "negocio"),
  );
  const uniqueFields = [...new Map(fields.map((c) => [c.key, c])).values()];
  const missing = variables.filter((v) => !value[v.chave]);

  const define = (key: string, source: FonteDeVariavel) => onChange({ ...value, [key]: source });

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <p className="text-sm font-medium">{t("Where each variable comes from")}</p>
      {variables.map((v) => {
        const source = value[v.chave];
        const selected =
          source?.kind === "contact_name"
            ? SOURCE_NAME
            : source?.kind === "contact_first_name"
              ? SOURCE_FIRST_NAME
              : source?.kind === "variavel"
                ? SOURCE_VARIABLE
                : source?.kind === "lead_custom"
                  ? uniqueFields.some((c) => c.key === source.key)
                    ? source.key
                    : SOURCE_FREEFORM
                  : "";
        const id = `variavel-${v.chave.replace(/[^a-z0-9]/gi, "-")}`;
        return (
          <div key={v.chave} className="space-y-1">
            <Label htmlFor={id} className="text-xs">
              <span className="font-mono">{v.marcador}</span>
              {v.noCabecalho ? ` · ${t("in the header")}` : ""}
              {v.antes || v.depois ? (
                <span className="ml-1 text-text-muted">
                  «…{v.antes.slice(-24)} <span className="font-mono">{v.marcador}</span> {v.depois.slice(0, 24)}…»
                </span>
              ) : null}
            </Label>
            <Select
              value={selected}
              onValueChange={(escolha) => {
                if (escolha === SOURCE_NAME) define(v.chave, { kind: "contact_name" });
                else if (escolha === SOURCE_FIRST_NAME) define(v.chave, { kind: "contact_first_name" });
                else if (escolha === SOURCE_FREEFORM) define(v.chave, { kind: "lead_custom", key: "campo" });
                else if (escolha === SOURCE_VARIABLE)
                  define(v.chave, { kind: "variavel", chave: SYSTEM_VARIABLES[0] ?? "nome" });
                else define(v.chave, { kind: "lead_custom", key: escolha });
              }}
            >
              <SelectTrigger id={id}>
                <SelectValue placeholder={t("Choose the source")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SOURCE_FIRST_NAME}>{t("Contact's first name")}</SelectItem>
                <SelectItem value={SOURCE_NAME}>{t("Contact name")}</SelectItem>
                {uniqueFields.map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    {c.label} ({c.key})
                  </SelectItem>
                ))}
                <SelectItem value={SOURCE_FREEFORM}>{t("Another deal field")}</SelectItem>
                {/* #3687 — a MESMA variável das outras telas, resolvida pelo
                    mesmo resolvedor. As origens acima continuam iguais. */}
                <SelectItem value={SOURCE_VARIABLE}>{t("System variable")}</SelectItem>
              </SelectContent>
            </Select>
            {source?.kind === "variavel" && (
              <Select
                value={source.chave}
                onValueChange={(key) => define(v.chave, { kind: "variavel", chave: key })}
              >
                <SelectTrigger aria-label={t("System variable")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SYSTEM_VARIABLES.map((name) => (
                    <SelectItem key={name} value={name}>
                      {`{{${name}}}`} — {t(variavelDoCatalogo(name)?.descricao ?? name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {source?.kind === "lead_custom" && !uniqueFields.some((c) => c.key === source.key) && (
              <Input
                aria-label={t("Deal field key")}
                value={source.key}
                onChange={(e) => define(v.chave, { kind: "lead_custom", key: e.target.value.trim() })}
              />
            )}
          </div>
        );
      })}
      <p className={missing.length > 0 ? "text-xs text-error-fg" : "text-xs text-text-muted"}>
        {t(
          "If a variable's source is missing, or the data is empty on the contact, the step is skipped and the reason appears on the timeline.",
        )}
      </p>
    </div>
  );
}

export function ActionForm({
  config,
  onChange,
}: {
  config: ConfigOf<"action">;
  onChange: (c: ConfigOf<"action">) => void;
}) {
  const t = useT();
  const [mode, setMode] = useState(config.mode);
  const [body, setBody] = useState(config.mode === "text" ? config.body : "");
// #4429 — OTHER copy variants for the same step. The first remains the
// `body` above; the engine alternates these on each send.
  const [variacoes, setVariacoes] = useState<string[]>(
    config.mode === "text" ? (config.variacoes ?? []) : [],
  );
  const [promptHint, setPromptHint] = useState(config.mode === "ai_message" ? config.prompt_hint : "");
  const [fallbackTemplateId, setFallbackTemplateId] = useState(
    config.mode === "ai_message" ? (config.fallback_template_id ?? "") : "",
  );
  const [templateId, setTemplateId] = useState(config.mode === "template" ? config.template_id : "");
  const [templateValues, setTemplateValues] = useState<VariaveisDoModelo>(
    config.mode === "template" ? (config.template_values ?? {}) : {},
  );
  const approved = useModelosAprovadosDoFluxo();
  const variablesFrom = (id: string) => approved.data?.find((m) => m.id === id)?.variaveis ?? [];
// #2734 — OPTIONAL step media: with an image, video, audio, or document (#2972),
// the text above becomes the CAPTION.
  const [mediaUrl, setMediaUrl] = useState(
    config.mode === "text" ? (config.media_url ?? "") : "",
  );
  const [error, setError] = useState<string | null>(null);

  const commit = (next: {
    mode: ModoDaAcao;
    body: string;
    variacoes: string[];
    mediaUrl: string;
    promptHint: string;
    fallbackTemplateId: string;
    templateId: string;
    templateValues: VariaveisDoModelo;
  }) => {
// Only variables from the selected model: switching models does not carry over its map
    // anterior.
    const keys = variablesFrom(next.templateId).map((v) => v.chave);
    const map =
      approved.data === undefined
        ? next.templateValues
        : Object.fromEntries(Object.entries(next.templateValues).filter(([key]) => keys.includes(key)));
// An empty box (just opened by the "Copy" button) is not a variant:
// sending it as-is would fail the entire schema and prevent the UI from saving the text.
    const extraCopy = next.variacoes.map((copy) => copy.trim()).filter((copy) => copy.length > 0);
    const candidate =
      next.mode === "text"
        ? {
            mode: "text" as const,
            body: next.body,
            ...(extraCopy.length > 0 ? { variacoes: extraCopy } : {}),
            ...(next.mediaUrl.trim() ? { media_url: next.mediaUrl.trim() } : {}),
          }
        : next.mode === "ai_message"
          ? {
              mode: "ai_message" as const,
              prompt_hint: next.promptHint,
              ...(next.fallbackTemplateId.trim() ? { fallback_template_id: next.fallbackTemplateId } : {}),
            }
          : {
              mode: "template" as const,
              template_id: next.templateId,
              ...(Object.keys(map).length > 0 ? { template_values: map } : {}),
            };
    const parsed = actionConfigSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t("Invalid configuration."));
      return;
    }
    setError(null);
    onChange(parsed.data);
  };

  const fields = { body, variacoes, mediaUrl, promptHint, fallbackTemplateId, templateId, templateValues };
  const selectedVariables = variablesFrom(templateId);

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="action-mode">{t("How to write the message")}</Label>
        <Select
          value={mode}
          onValueChange={(v) => {
            const next = v as ModoDaAcao;
            setMode(next);
            commit({ mode: next, ...fields });
          }}
        >
          <SelectTrigger id="action-mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {opcoes(MODOS_DA_ACAO).map(({ valor: value, rotulo: label }) => (
              <SelectItem key={value} value={value}>
                {t(label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {mode === "text" ? (
        <div className="space-y-2">
          {/*
            O CAMPO COM VARIÁVEIS (#3687) — o MESMO da automação, da campanha e
            da resposta rápida. Até aqui o follow-up não oferecia variável
            nenhuma: quem escrevia tinha de adivinhar `{{primeiro_nome}}`.
          */}
          <CampoComVariaveis
            id="action-body"
            rotulo={t("Text sent to the contact")}
            fonte="automacao"
            valor={body}
            onChange={(text) => {
              setBody(text);
              commit({ mode, ...fields, body: text });
            }}
            linhas={4}
            maxLength={4000}
            extras={FOLLOWUP_SHORTCUTS.map((a) => ({ ...a, rotulo: t(a.rotulo) }))}
          />
          <p className="text-xs text-text-muted">
            {t("Goes out exactly like this, without AI. In the loop,")} {t("{{volta}}")} {t("and")} {t("{{voltas}}")} {t("turn into the round number.")}
          </p>
          <p className="text-xs text-text-muted">
            {t('To avoid depending on the data, add fallback text: {{primeiro_nome|"student"}}.')}
          </p>
          <p className="text-xs text-text-muted">
            {t("To write a date in the customer's format, use {{campo|data}}.")}
          </p>
          <p className="text-xs text-text-muted">
            {t("To make the line disappear when the field is empty, wrap it: {{#campo}}label {{campo}}{{/campo}}.")}
          </p>
          <div className="space-y-2 rounded-sm border border-border p-2" data-testid="action-variacoes">
            <Label>{t("Other wordings of the same step (optional)")}</Label>
            <p className="text-xs text-text-muted">
              {t("The engine alternates between the text above and the wordings below on each send — so the contact doesn't receive the same sentence twice in a row.")}
            </p>
            {variacoes.map((copy, idx) => (
              <div key={idx} className="flex items-start gap-2">
                {/* Cada redação usa o MESMO campo com variáveis do texto principal
                    (#3687): mesmo seletor, mesma prévia, mesmos atalhos da volta. */}
                <div className="min-w-0 flex-1">
                  <CampoComVariaveis
                    id={`action-variacao-${idx}`}
                    rotulo={`${t("Wording")} ${idx + 2}`}
                    fonte="automacao"
                    valor={copy}
                    onChange={(text) => {
                      const next = variacoes.map((current, i) => (i === idx ? text : current));
                      setVariacoes(next);
                      commit({ mode, ...fields, variacoes: next });
                    }}
                    linhas={3}
                    maxLength={4000}
                    placeholder={t("Another way to say the same thing")}
                    extras={FOLLOWUP_SHORTCUTS.map((a) => ({ ...a, rotulo: t(a.rotulo) }))}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("Remove wording")}
                  onClick={() => {
                    const next = variacoes.filter((_, i) => i !== idx);
                    setVariacoes(next);
                    commit({ mode, ...fields, variacoes: next });
                  }}
                >
                  <Trash size={14} aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={variacoes.length >= MAX_VARIACOES_DO_PASSO}
              onClick={() => setVariacoes([...variacoes, ""])}
            >
              <Plus size={14} aria-hidden className="mr-1" /> {t("Wording")}
            </Button>
          </div>
          <div className="space-y-2">
            <Label htmlFor="action-media-url">{t("Image, video, audio or document (optional)")}</Label>
            <Input
              id="action-media-url"
              type="url"
              maxLength={2000}
              value={mediaUrl}
              placeholder="https://…/oferta.pdf"
              onChange={(e) => {
                setMediaUrl(e.target.value);
                commit({ mode, ...fields, mediaUrl: e.target.value });
              }}
            />
            <p className="text-xs text-text-muted">
              {t("With an image, a video, an audio or a document, the text above becomes the file's caption (audio goes out as a voice message, without a caption — the text isn't sent with it). After 24 hours without a reply from the customer, media doesn't go out — only an approved template reaches them.")}
            </p>
          </div>
        </div>
      ) : mode === "ai_message" ? (
        <>
          <div className="space-y-2">
            <Label htmlFor="action-prompt-hint">{t("Instruction for the AI")}</Label>
            <Textarea
              id="action-prompt-hint"
              maxLength={1000}
              value={promptHint}
              onChange={(e) => {
                setPromptHint(e.target.value);
                commit({ mode, ...fields, promptHint: e.target.value });
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="action-fallback">
              {t("If the 24-hour window has already closed, send this approved template instead of the AI")}
            </Label>
            <ModelSelector
              id="action-fallback"
              valor={fallbackTemplateId}
              permiteVazio
              soAprovados
              onChange={(v) => {
                setFallbackTemplateId(v);
                commit({ mode, ...fields, fallbackTemplateId: v });
              }}
            />
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="action-template-id">{t("Message template")}</Label>
          <ModelSelector
            id="action-template-id"
            valor={templateId}
            permiteVazio={false}
            soAprovados={false}
            onChange={(v) => {
              setTemplateId(v);
              commit({ mode, ...fields, templateId: v });
            }}
          />
          {selectedVariables.length > 0 && (
            <VariableMap
              variaveis={selectedVariables}
              valor={templateValues}
              onChange={(next) => {
                setTemplateValues(next);
                commit({ mode, ...fields, templateValues: next });
              }}
            />
          )}
          <p className="text-xs text-text-muted">
            {t("After 24 hours without a reply from the client, only a WhatsApp-approved template can reach them.")}
          </p>
        </div>
      )}
      {error && <p className="text-xs text-error-fg">{error}</p>}
    </div>
  );
}

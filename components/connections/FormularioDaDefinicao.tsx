"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { PreviaDaDefinicao } from "./PreviaDaDefinicao";
import {
  contarVariaveis,
  IDIOMAS_DA_DEFINICAO,
  idiomaInicialDaDefinicao,
  lerConteudo,
  LIMITE_BOTOES,
  LIMITE_CORPO,
  LIMITE_RODAPE,
  montarComponents,
  paraFormulario,
  type BotaoDaDefinicao,
} from "@/lib/channels/template-conteudo";
import { cn } from "@/lib/utils";
import {
  LIMITES_DO_MODELO,
  problemasDoModelo,
  textoDoProblema,
  type CampoDoModelo,
  type ProblemaDoModelo,
} from "@/lib/channels/limites-do-modelo";
import { useT } from "@/hooks/i18n/useT";
import { useLocaleDaOrgAtiva } from "@/hooks/auth/AuthProvider";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";

export interface ModeloEmEdicao {
  name: string;
  language: string;
  category: string | null;
  components: unknown[];
}

export interface CorpoDoModelo {
  acao: "criar" | "editar";
  name: string;
  language: string;
  category?: string;
  components: unknown[];
}

export function FormularioDaDefinicao({
  editando: editing = null,
  salvando: saving = false,
  rotaDeMidia: routeOfMedia = "/api/v1/channels/partner/templates/media",
  onEnviar: onSend,
}: {
  editando?: ModeloEmEdicao | null;
  salvando?: boolean;
  rotaDeMidia?: string;
  onEnviar: (bodyLocal: CorpoDoModelo) => void;
}) {
  const t = useT();
  const phoneExample = useTelefoneExemplo();

  const initial = editing ? paraFormulario(lerConteudo(editing.components)) : null;

  const [nameLocal, setName] = useState(editing?.name ?? "");
  const localeOfOrg = useLocaleDaOrgAtiva();
  const [languageLocal, setLanguage] = useState(editing?.language ?? idiomaInicialDaDefinicao(localeOfOrg));
  const [categoria, setCategory] = useState(editing?.category ?? "UTILITY");
  const [bodyLocal2, setBody] = useState(initial?.corpo ?? "");
  const [footerLocal, setFooter] = useState(initial?.rodape ?? "");
  const [exemplos, setExamples] = useState<string[]>(initial?.exemplos ?? []);
  const [cabecalho, setCabecalho] = useState(initial?.cabecalho ?? "");
  const [mediaUrl, setMidiaUrl] = useState(initial?.midiaUrl ?? "");
  const [buttons, setButtons] = useState<BotaoDaDefinicao[]>(initial?.botoes ?? []);
  const [uploading, setUploading] = useState(false);

  const nVariaveis = contarVariaveis(bodyLocal2);

  const problemas = problemasDoModelo({
    corpo: bodyLocal2,
    cabecalhoTexto: cabecalho,
    rodape: footerLocal,
    botoes: buttons,
    exemplos,
  });
  const problemOf = (field: CampoDoModelo, buttonLocal?: number): ProblemaDoModelo | undefined =>
    problemas.find((p) => p.campo === field && (buttonLocal === undefined || p.botao === buttonLocal));

  const counter = (fieldLocal: CampoDoModelo, current: number, limit: number) => {
    const exceeded = current > limit;
    return (
      <span
        data-contador={fieldLocal}
        data-excedido={exceeded ? "true" : undefined}
        className={cn(
          "self-end text-[10px]",
          exceeded ? "font-semibold text-destructive" : "text-muted-foreground",
        )}
      >
        {current}/{limit}
      </span>
    );
  };

  const errorOfField = (fieldLocal2: CampoDoModelo, problem: ProblemaDoModelo | undefined) =>
    problem ? (
      <p
        data-erro-do-campo={fieldLocal2}
        role="alert"
        className="basis-full text-[11px] font-medium text-destructive"
      >
        {textoDoProblema(problem, t)}
      </p>
    ) : null;

  const counterOfHeader = counter(
    "cabecalhoTexto",
    cabecalho.length,
    LIMITES_DO_MODELO.cabecalhoTexto,
  );
  const errorOfHeader = errorOfField("cabecalhoTexto", problemOf("cabecalhoTexto"));
  const counterOfBody = counter("corpo", bodyLocal2.length, LIMITE_CORPO);
  const errorOfBody = errorOfField("corpo", problemOf("corpo"));
  const counterOfFooter = counter("rodape", footerLocal.length, LIMITE_RODAPE);
  const errorOfFooter = errorOfField("rodape", problemOf("rodape"));
  const temProblema = problemas.length > 0;

  return (
    <div
      className="grid scroll-mt-4 grid-cols-1 gap-4 rounded-md border border-border p-3 lg:grid-cols-[1fr_20rem]"
      data-formulario-do-modelo={editing ? "editar" : "criar"}
    >
      <div className="flex min-w-0 flex-col gap-2">
        {editing && (
          <p className="break-words text-sm font-medium">
            {t("Editing")} <span className="break-all font-mono">{editing.name}</span>{" "}
            <span className="text-xs font-normal text-muted-foreground">
              — {t("name, language, and category don't change after it's created.")}
            </span>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <input
            value={nameLocal}
            onChange={(e) => setName(e.target.value)}
            placeholder="nome_do_modelo"
            aria-label={t("Template name")}
            disabled={!!editing}
            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
          />
          <select
            value={languageLocal}
            onChange={(e) => setLanguage(e.target.value)}
            aria-label={t("Language")}
            disabled={!!editing}
            className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60 sm:w-56"
          >
            {IDIOMAS_DA_DEFINICAO.map((i) => (
              <option key={i.codigo} value={i.codigo}>
                {t(i.rotulo)} ({i.codigo})
              </option>
            ))}
          </select>
        </div>
        <select
          value={categoria}
          onChange={(e) => setCategory(e.target.value)}
          aria-label={t("Category")}
          disabled={!!editing}
          className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
        >
          <option value="UTILITY">
            {t("Utility — order updates, appointments, billing")}
          </option>
          <option value="MARKETING">{t("Marketing — promotions, news, re-engagement")}</option>
          <option value="AUTHENTICATION">{t("Authentication — verification code")}</option>
        </select>

        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap gap-2">
            <input
              value={cabecalho}
              onChange={(e) => {
                setCabecalho(e.target.value);
                if (e.target.value) setMidiaUrl("");
              }}
              placeholder={t("Text header (optional)")}
              aria-label={t("Text header")}
              disabled={!!mediaUrl}
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50"
            />
            <label
              className={cn(
                "flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-md border border-dashed border-input px-2 text-sm text-muted-foreground hover:bg-muted",
                cabecalho && "pointer-events-none opacity-50",
              )}
            >
              {uploading
                ? t("Uploading…")
                : mediaUrl
                  ? t("Change image")
                  : t("Upload image (JPG/PNG)")}
              <input
                type="file"
                accept="image/jpeg,image/png"
                className="hidden"
                aria-label={t("Header image")}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setUploading(true);
                  try {
                    const fd = new FormData();
                    fd.append("file", f);
                    const r = await fetch(routeOfMedia, {
                      method: "POST",
                      body: fd,
                    });
                    const j = (await r.json()) as { data?: { url?: string }; error?: { message?: string } };
                    if (!r.ok || !j.data?.url) {
                      toast.error(t(j.error?.message ?? "I couldn't upload the image."));
                      return;
                    }
                    setMidiaUrl(j.data.url);
                    setCabecalho("");
                  } finally {
                    setUploading(false);
                    e.target.value = "";
                  }
                }}
              />
            </label>
          </div>
          {counterOfHeader}
          {errorOfHeader}
        </div>

        <div className="flex flex-col gap-1">
          <textarea
            value={bodyLocal2}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t("Message text. Use {{1}}, {{2}} for values that change.")}
            aria-label={t("Content")}
            className={cn(
              "min-h-20 w-full min-w-0 rounded-md border border-input bg-background px-2 py-1.5 text-sm",
              problemOf("corpo") && "border-destructive",
            )}
          />
          {counterOfBody}
          {errorOfBody}
        </div>

        <div className="flex flex-col gap-1">
          <input
            value={footerLocal}
            onChange={(e) => setFooter(e.target.value)}
            placeholder={t("Footer (optional) — small text at the end of the message")}
            aria-label={t("Footer")}
            className={cn(
              "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm",
              problemOf("rodape") && "border-destructive",
            )}
          />
          {counterOfFooter}
          {errorOfFooter}
        </div>

        <div className="flex flex-col gap-1.5">
          {buttons.map((b, i) => {
            const counterOfText = counter(
              "textoDoBotao",
              b.texto.length,
              LIMITES_DO_MODELO.textoDoBotao,
            );
            const errorOfText = errorOfField("textoDoBotao", problemOf("textoDoBotao", i + 1));
            const errorOfUrl = errorOfField("urlDoBotao", problemOf("urlDoBotao", i + 1));
            return (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                value={b.tipo}
                onChange={(e) => {
                  const p = [...buttons];
                  p[i] = { ...b, tipo: e.target.value as BotaoDaDefinicao["tipo"] };
                  setButtons(p);
                }}
                aria-label={`${t("Button type")} ${i + 1}`}
                className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm sm:w-40"
              >
                <option value="quick_reply">{t("Quick reply")}</option>
                <option value="url">{t("Open link")}</option>
                <option value="phone_number">Ligar</option>
              </select>
              <input
                value={b.texto}
                onChange={(e) => {
                  const p = [...buttons];
                  p[i] = { ...b, texto: e.target.value };
                  setButtons(p);
                }}
                placeholder={t("Button text")}
                aria-label={`${t("Button text")} ${i + 1}`}
                className={cn(
                  "h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm",
                  problemOf("textoDoBotao", i + 1) && "border-destructive",
                )}
              />
              {counterOfText}
              {b.tipo === "url" && (
                <input
                  value={b.url ?? ""}
                  onChange={(e) => {
                    const p = [...buttons];
                    p[i] = { ...b, url: e.target.value };
                    setButtons(p);
                  }}
                  placeholder="https://…"
                  aria-label={`${t("Button URL")} ${i + 1}`}
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                />
              )}
              {b.tipo === "phone_number" && (
                <input
                  value={b.telefone ?? ""}
                  onChange={(e) => {
                    const p = [...buttons];
                    p[i] = { ...b, telefone: e.target.value };
                    setButtons(p);
                  }}
                  placeholder={phoneExample}
                  aria-label={`${t("Button phone number")} ${i + 1}`}
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                />
              )}
              <button
                type="button"
                onClick={() => setButtons(buttons.filter((_, j) => j !== i))}
                className="text-xs text-muted-foreground hover:text-destructive"
                aria-label={`${t("Remove button")} ${i + 1}`}
              >
                {t("remove")}
              </button>
              {errorOfText}
              {errorOfUrl}
            </div>
            );
          })}
          {buttons.length < LIMITE_BOTOES && (
            <button
              type="button"
              onClick={() => setButtons([...buttons, { tipo: "quick_reply", texto: "" }])}
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              + {t("Add button")} ({buttons.length}/{LIMITE_BOTOES})
            </button>
          )}
        </div>

        {nVariaveis > 0 && (
          <div className="flex flex-col gap-1.5 rounded-md border border-amber-300 bg-amber-50/50 p-2 dark:border-amber-800/60 dark:bg-amber-950/20">
            <p className="text-[11px] text-amber-900 dark:text-amber-200">
              {t("Review requires an example for each value. Without them the template is rejected.")}
            </p>
            {Array.from({ length: nVariaveis }, (_, i) => {
              const withoutExample = problemas.some(
                (p) => p.campo === "exemploDaVariavel" && p.variavel === i + 1,
              );
              return (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">
                    {`{{${i + 1}}}`}
                  </span>
                  <input
                    value={exemplos[i] ?? ""}
                    onChange={(e) => {
                      const next = [...exemplos];
                      next[i] = e.target.value;
                      setExamples(next);
                    }}
                    placeholder={t("e.g.: Maria")}
                    aria-label={`${t("Value example")} ${i + 1}`}
                    className={cn(
                      "h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm",
                      withoutExample && "border-destructive",
                    )}
                  />
                </div>
              );
            })}
            {problemas
              .filter((p) => p.campo === "exemploDaVariavel")
              .map((p) => (
                <p
                  key={p.variavel}
                  data-erro-do-campo="exemploDaVariavel"
                  role="alert"
                  className="text-[11px] font-medium text-destructive"
                >
                  {textoDoProblema(p, t)}
                </p>
              ))}
          </div>
        )}

        <p className="text-[11px] text-muted-foreground">
          {editing
            ? t(
                "When you save, the platform reviews the template again. Meta limits how many times an approved template can be edited; if you go over the limit, its response appears here.",
              )
            : t(
                "The platform reviews before approving — the template starts pending and disappears from the send list until it decides.",
              )}
        </p>
        <div className="flex sm:justify-end">
          <Button
            type="button"
            size="sm"
            disabled={!nameLocal.trim() || !bodyLocal2.trim() || saving || temProblema}
            onClick={() => {
              const components = montarComponents({
                body: bodyLocal2,
                footer: footerLocal,
                exemplos,
                cabecalho: { texto: cabecalho, midiaUrl: mediaUrl },
                botoes: buttons,
              });
              onSend(
                editing
                  ? { acao: "editar", name: editing.name, language: editing.language, components }
                  : {
                      acao: "criar",
                      name: nameLocal.trim(),
                      language: languageLocal.trim(),
                      category: categoria,
                      components,
                    },
              );
            }}
            className="w-full sm:w-auto"
          >
            {editing ? t("Save and submit for review") : t("Submit for review")}
          </Button>
        </div>
      </div>

      <div className="min-w-0 lg:sticky lg:top-4 lg:self-start">
        <PreviaDaDefinicao
          cabecalho={cabecalho}
          midiaUrl={mediaUrl}
          corpo={bodyLocal2}
          rodape={footerLocal}
          botoes={buttons}
        />
      </div>
    </div>
  );
}

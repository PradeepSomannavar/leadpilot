"use client";
import { useEffect, useId, useState } from "react";
/**
 * CustomFieldsEditor — lê `crm_pipelines.settings.fields[]` e renderiza o
 * input certo por tipo.
 */
import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { exemploDoCampoDeMoeda, lerCampoDeMoeda, semAMoeda, valorDoCampoDeMoeda } from "@/lib/leads/campo-de-moeda";
import { MOEDA_PADRAO } from "@/lib/money";
import { Input } from "@/components/ui/input";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { buscarOpcoes, valorCanonico } from "@/lib/leads/campos-pesquisaveis";
import { cn } from "@/lib/utils";
import { camposVisiveis, type MostrarQuando } from "@/lib/schemas/mostrar-quando";
import { mensagemDoCampo } from "@/lib/leads/padrao-do-campo";

import { FileUploadCustomField } from "@/components/kanban/FileUploadCustomField";

export type CustomFieldType =
  | "text"
  | "textarea"
  | "number"
  | "currency"
  | "date"
  | "select"
  | "multiselect"
  | "searchable_select"
  | "boolean"
  | "email"
  | "phone"
  | "url"
  | "file";

export interface CustomFieldDef {
  key: string;
  label: string;
  type: CustomFieldType;
  required?: boolean;
  options?: Array<{ value: string; label: string; aliases?: string[] }>;
  /** A condição de exibição (issue #2728) — `lib/schemas/mostrar-quando.ts`. */
  mostrar_quando?: MostrarQuando;
  /** O FORMATO do valor (#2730) — ver `lib/leads/padrao-do-campo`. */
  padrao?: string;
  /** A frase do dono para quem digitar fora do formato (#2730). */
  mensagem_padrao?: string;
  /** Só no `searchable_select`: aceita valor fora da lista (issue #2521). */
  allow_new?: boolean;
  /**
   * Só no `searchable_select`: guarda VÁRIOS valores canônicos, em vez de um
   * (issue #3182).
   */
  multiple?: boolean;
}

interface Props {
  fields: CustomFieldDef[];
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  mode: "lead" | "contact";
  disabled?: boolean;
  className?: string;
  leadId?: string;
}

export function CustomFieldsEditor({ fields, value, onChange, mode, disabled, className, leadId }: Props) {
  const t = useT();
  const [rascunhosDeMoeda, setRascunhosDeMoeda] = useState<Record<string, string>>({});
  // O rascunho do `searchable_select`: enquanto a pessoa digita, o input mostra
  // o TEXTO buscado;
  const [rascunhosDeBusca, setRascunhosDeBusca] = useState<Record<string, string>>({});
  // Os campos cujo último blur RECUSOU o texto (fora da lista, sem `allow_new`).
  // Sem o aviso, o input só voltava ao valor anterior e a pessoa não sabia por quê.
  const [recusados, setRecusados] = useState<Record<string, true>>({});
  // A lista aberta do `searchable_select` e a opção destacada nela. Um campo
  // por vez, porque só um tem o foco. `-1` = nada destacado:
  const [buscaAberta, setBuscaAberta] = useState<string | null>(null);
  const [destacado, setDestacado] = useState(-1);
  const baseId = useId();
  // A lista é `absolute` e abre para baixo, dentro de containers que rolam
  // (dossiê, diálogo Editar contato):
  useEffect(() => {
    if (buscaAberta === null) return;
    const lista = document.getElementById(`${baseId}-${buscaAberta}-opcoes`);
    lista?.scrollIntoView?.({ block: "nearest" });
    if (destacado >= 0) {
      document
        .getElementById(`${baseId}-${buscaAberta}-opcoes-${destacado}`)
        ?.scrollIntoView?.({ block: "nearest" });
    }
  }, [baseId, buscaAberta, destacado, rascunhosDeBusca]);
  // O campo é do mesmo caminho do contato: o exemplo segue o país da
  // organização, e não o DDI brasileiro em duro.
  const org = useActiveOrg();
  const telefoneExemplo = perfilDoPais(org?.country).telefoneExemplo;
  // O campo de moeda na moeda da organização (`lib/leads/campo-de-moeda.ts`).
  const moedaDoCampo = org?.currency ?? MOEDA_PADRAO;
  function set(key: string, v: unknown) {
    onChange({ ...value, [key]: v });
  }

  function gravarMoeda(key: string) {
    const draft = rascunhosDeMoeda[key];
    if (draft === undefined) return;
    const raw = semAMoeda(draft, moedaDoCampo);
    const centavos = raw === "" ? null : lerCampoDeMoeda(raw, moedaDoCampo);
    if (centavos !== null) set(key, centavos / 100);
    else if (raw === "") set(key, null);
    setRascunhosDeMoeda((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  /** Os campos que ESTA vez aparecem — o filtro da condição (issue #2728). */
  const visiveis = camposVisiveis(fields, value);

  return (
    <div className={cn("grid grid-cols-1 gap-4 md:grid-cols-2", className)}>
      {visiveis.map((f) => {
        const v = value[f.key];
        const id = `cf-${f.key}`;

        // A MESMA régua da API (`422`) e da gravação pela IA (erro de ensino),
        // decidida em `lib/leads/padrao-do-campo`.
        const textoDoErro = mensagemDoCampo(f, v, t);

        const labelEl = (
          <>
            <Label htmlFor={id}>
              {f.label}
              {f.required && <span className="ml-1 text-error-fg">*</span>}
            </Label>
            {textoDoErro && (
              <p id={`${id}-erro`} role="alert" className="text-sm text-error-fg">
                {textoDoErro}
              </p>
            )}
          </>
        );

        switch (f.type) {
          case "textarea":
            return (
              <div key={f.key} className="space-y-2 md:col-span-2">
                {labelEl}
                <Textarea
                  id={id}
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
          case "number":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="number"
                  value={typeof v === "number" ? v : ""}
                  onChange={(e) =>
                    set(f.key, e.target.value === "" ? null : Number(e.target.value))
                  }
                  disabled={disabled}
                />
              </div>
            );
          case "currency": {
            const valorNumerico = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : null;
            const formatado =
              valorNumerico !== null && Number.isFinite(valorNumerico)
                ? valorDoCampoDeMoeda(valorNumerico, moedaDoCampo)
                : "";
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="text"
                  inputMode="decimal"
                  value={rascunhosDeMoeda[f.key] ?? formatado}
                  onChange={(e) => setRascunhosDeMoeda((current) => ({ ...current, [f.key]: e.target.value }))}
                  onBlur={() => gravarMoeda(f.key)}
                  onKeyDown={(e) => {
                    // Enter envia o formulário sem tirar o foco. Entrega o
                    // rascunho antes do submit, usando a mesma leitura do blur.
                    if (e.key === "Enter") gravarMoeda(f.key);
                  }}
                  disabled={disabled}
                  placeholder={exemploDoCampoDeMoeda(moedaDoCampo)}
                />
              </div>
            );
          }
          case "date":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="date"
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
          case "select":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Select
                  value={typeof v === "string" ? v : ""}
                  onValueChange={(val) => set(f.key, val)}
                  disabled={disabled}
                >
                  <SelectTrigger id={id}>
                    <SelectValue placeholder={t("Select…")} />
                  </SelectTrigger>
                  <SelectContent>
                    {f.options?.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          // A MÚLTIPLA ESCOLHA (`multiselect`, #2979) usa o MESMO seletor
          // compacto da lista pesquisável múltipla:
          case "multiselect":
          case "searchable_select": {
            // LISTA PESQUISÁVEL (#2521): um input com autocompletar sobre as
            // opções.
            const opcoes = f.options ?? [];
            // O MODO MÚLTIPLO da lista pesquisável (#3182): o registro é uma
            // LISTA de `value` canônicos e o que já foi escolhido aparece em …
            const multiplo = f.type === "multiselect" || f.multiple === true;
            // `allow_new` é chave da lista pesquisável: no `multiselect` só
            // entra o que está nas opções, como nas caixinhas de antes.
            const aceitaNovo = f.type === "searchable_select" && f.allow_new === true;
            // Um valor único já gravado (o campo virou múltiplo depois, ou o
            // diálogo de campos exigidos gravou uma escolha só) é uma lista de …
            const escolhidos = !multiplo
              ? []
              : Array.isArray(v)
                ? (v as unknown[]).filter((x): x is string => typeof x === "string")
                : typeof v === "string" && v.trim() !== ""
                  ? [v]
                  : [];
            const canonico = !multiplo && typeof v === "string" ? v : "";
            const rotuloAtual = opcoes.find((o) => o.value === canonico)?.label ?? canonico;
            const rotuloDe = (valor: string) => opcoes.find((o) => o.value === valor)?.label ?? valor;
            const rascunho = rascunhosDeBusca[f.key];
            const listaId = `${baseId}-${f.key}-opcoes`;
            // A lista é NOSSA, não um `<datalist>`: o navegador refiltra o
            // datalist pelo rótulo e leva acento em conta, e "sao paulo" ou …
            const resultados = buscarOpcoes(opcoes, rascunho ?? "");
            const aberta = buscaAberta === f.key && resultados.length > 0;
            const limparRascunho = () =>
              setRascunhosDeBusca(({ [f.key]: _limpo, ...resto }) => resto);
            const fechar = () => {
              setBuscaAberta(null);
              setDestacado(-1);
            };
            // O REGISTRO de uma escolha: no valor único a string; no múltiplo a
            // lista com o novo item no fim.
            const gravar = (valor: string) => {
              if (!multiplo) {
                set(f.key, valor);
                return;
              }
              set(f.key, escolhidos.includes(valor) ? escolhidos : [...escolhidos, valor]);
            };
            const escolher = (valor: string) => {
              gravar(valor);
              limparRascunho();
              setRecusados(({ [f.key]: _limpo, ...resto }) => resto);
              fechar();
            };
            // Sem escolha explícita, o texto digitado vale se casar exatamente
            // (ou se o campo aceita valor novo). Mesma régua no blur e no Enter.
            const resolverRascunho = () => {
              fechar();
              if (rascunho === undefined) return;
              const achado = valorCanonico(opcoes, rascunho);
              if (achado !== null) gravar(achado);
              // Num campo múltiplo o rascunho vazio não é escrita: os chips já
              // escolhidos são o registro, e limpar o texto do input não os apaga.
              else if (rascunho.trim() === "") {
                if (!multiplo) set(f.key, "");
              } else if (aceitaNovo) gravar(rascunho.trim());
              // Sem casar e sem `allow_new`, o valor não é gravado: o
              // input volta ao que estava, e o aviso abaixo explica.
              else setRecusados((current) => ({ ...current, [f.key]: true }));
              limparRascunho();
            };
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                {/* OS CHIPS (#3182): o que já foi escolhido, um por opção, com
                    o rótulo da lista e um botão para tirar. É o que substitui o
                    despejo da lista INTEIRA de opções na ficha — com 200
                    fornecedores, o registro ocupa o espaço do que foi escolhido,
                    não o da lista. */}
                {multiplo && escolhidos.length > 0 && (
                  <ul className="flex flex-wrap gap-1" aria-label={t("Chosen")}>
                    {escolhidos.map((valor) => {
                      const rotulo = rotuloDe(valor);
                      return (
                        <li
                          key={valor}
                          className="flex items-center gap-1 rounded-sm border border-border bg-surface px-2 py-0.5 text-xs"
                        >
                          {rotulo}
                          <button
                            type="button"
                            aria-label={`${t("Remove")} ${rotulo}`}
                            className="text-text-muted hover:text-error-fg"
                            onClick={() => set(f.key, escolhidos.filter((x) => x !== valor))}
                            disabled={disabled}
                          >
                            ×
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="relative">
                  <Input
                    id={id}
                    type="text"
                    role="combobox"
                    aria-expanded={aberta}
                    aria-controls={listaId}
                    aria-autocomplete="list"
                    aria-activedescendant={
                      aberta && destacado >= 0 ? `${listaId}-${destacado}` : undefined
                    }
                    autoComplete="off"
                    placeholder={
                      multiplo ? t("Type to search and add…") : t("Type to search…")
                    }
                    value={rascunho ?? (multiplo ? "" : rotuloAtual)}
                    onFocus={() => {
                      setBuscaAberta(f.key);
                      setDestacado(-1);
                    }}
                    onChange={(e) => {
                      setRascunhosDeBusca((current) => ({ ...current, [f.key]: e.target.value }));
                      setRecusados(({ [f.key]: _limpo, ...resto }) => resto);
                      setBuscaAberta(f.key);
                      setDestacado(-1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        if (!aberta) setBuscaAberta(f.key);
                        else setDestacado((i) => Math.min(i + 1, resultados.length - 1));
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setDestacado((i) => Math.max(i - 1, 0));
                      } else if (e.key === "Enter") {
                        // Com a lista aberta (ou texto ainda não resolvido), o Enter é
                        // do CAMPO, nunca do formulário:
                        if (!aberta && rascunho === undefined) return;
                        e.preventDefault();
                        const alvo = aberta ? resultados[destacado] : undefined;
                        if (alvo) escolher(alvo.value);
                        else resolverRascunho();
                      } else if (e.key === "Escape") {
                        fechar();
                      }
                    }}
                    onBlur={() => {
                      // Destacar com as setas e sair com Tab é escolha explícita.
                      const alvo = aberta ? resultados[destacado] : undefined;
                      if (alvo) {
                        escolher(alvo.value);
                        return;
                      }
                      resolverRascunho();
                    }}
                    disabled={disabled}
                  />
                  {aberta && (
                    <ul
                      id={listaId}
                      role="listbox"
                      className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-surface shadow-md"
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      {resultados.map((o, i) => (
                        <li
                          key={o.value}
                          id={`${listaId}-${i}`}
                          role="option"
                          aria-selected={i === destacado}
                          className={cn(
                            "flex min-h-11 cursor-pointer items-center px-3 py-2 text-sm",
                            i === destacado
                              ? "bg-accent text-accent-foreground"
                              : "hover:bg-accent/50",
                          )}
                          onClick={() => escolher(o.value)}
                        >
                          {o.label}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {recusados[f.key] && (
                  <p className="text-xs text-destructive">
                    {t("That value isn't in the list. Choose one of the options.")}
                  </p>
                )}
                {aceitaNovo && (
                  <p className="text-xs text-muted-foreground">
                    {t("This field accepts a new value, outside the list.")}
                  </p>
                )}
              </div>
            );
          }
          case "boolean":
            return (
              <div key={f.key} className="flex items-center justify-between gap-4 md:col-span-2">
                {labelEl}
                <Switch
                  id={id}
                  checked={Boolean(v)}
                  onCheckedChange={(c) => set(f.key, c)}
                  disabled={disabled}
                />
              </div>
            );
          case "email":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="email"
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
          case "phone":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="tel"
                  placeholder={telefoneExemplo}
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
                <p className="text-xs text-muted-foreground">{t("E.164 format")}</p>
              </div>
            );
          case "file":
            // O anexo é do NEGÓCIO (`crm_lead_attachments.lead_id`): na ficha do
            // contato não há negócio para pendurar o arquivo, então não há upload.
            if (mode === "contact" || !leadId) {
              return (
                <div key={f.key} className="space-y-1">
                  <Label className="text-xs">{f.label}</Label>
                  <p className="text-xs text-muted-foreground">{t("Attachments stay on the deal.")}</p>
                </div>
              );
            }
            // Sem `onChange`: a lista mora em `crm_lead_attachments`, nunca em `custom_fields`.
            return (
              <FileUploadCustomField
                key={f.key}
                fieldKey={f.key}
                label={f.label}
                required={f.required}
                leadId={leadId}
                disabled={disabled}
              />
            );
          case "url":
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="url"
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
          case "text":
          default:
            return (
              <div key={f.key} className="space-y-2">
                {labelEl}
                <Input
                  id={id}
                  type="text"
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  disabled={disabled}
                />
              </div>
            );
        }
      })}
    </div>
  );
}

"use client";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { motivoDaFalhaDaMensagem } from "@/lib/inbox/motivo-da-falha";

import { Button } from "@/components/ui/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { useSendMessage } from "@/hooks/inbox/useSendMessage";
import { PreviaDoModelo } from "@/components/channels/PreviaDoModelo";
import { renderTemplatePreview } from "@/lib/channels/meta/render-template";
import { fonteDeTemplates, rotaDeTemplates } from "@/lib/channels/templates-fonte";
import { lerConteudo } from "@/lib/channels/template-conteudo";
import { cn } from "@/lib/utils";

/** A janela fechou — e aqui está o caminho de volta. */
/** Um valor que o modelo exige no envio. Espelha `TemplateView['slots'][n]`. */
interface Slot {
  /** `'1'`, `'2'` ou nomeada — o que o operador vê no `{{…}}` do texto. */
  key: string;
  /** `image` | `video` | `document` | `text` | `url_suffix` | `coupon_code`. */
  expects: string;
  /** Rótulo humano do endereço: "cabeçalho", "corpo", "botão 1 (url)". */
  onde: string;
  /** A chave deste valor em `template_values`. Ver o cabeçalho do arquivo. */
  valueKey: string;
}

/** Rótulo do campo: diz ONDE o valor entra e O QUE ele é. */
function rotuloDoSlot(slot: Slot, t: (s: string) => string): string {
  const oQue =
    slot.expects === "image"
      ? t("image link")
      : slot.expects === "video"
        ? t("video link")
        : slot.expects === "document"
          ? t("document link")
          : slot.expects === "url_suffix"
            ? t("URL suffix")
            : slot.expects === "coupon_code"
              ? t("coupon code")
              : `{{${slot.key}}}`;
  return `${slot.onde} — ${oQue}`;
}

/** Mídia entra por URL pública: a Meta baixa o arquivo do link que mandamos. */
function ehMidia(slot: Slot): boolean {
  return slot.expects === "image" || slot.expects === "video" || slot.expects === "document";
}

interface ModeloAprovado {
  name: string;
  language: string;
  status: string;
  slots?: Slot[];
  /** A definição aprovada. É de onde sai o texto que vai no `body` do envio. */
  components?: unknown[];
  /** Links salvos no modelo, na chave de `template_values`. Ausente = fonte não guarda. */
  savedValues?: Record<string, string>;
}

/** O texto da definição aprovada, que vai no `body` do envio. */
function textoDoModelo(modelo: ModeloAprovado): string {
  return lerConteudo(modelo.components ?? []).body?.trim() || modelo.name;
}

export function JanelaFechadaAviso({
  conversationId,
  provider,
  motivo,
}: {
  conversationId: string;
  /** Decide de ONDE vêm as definições. A tela não interpreta este valor. */
  provider: string | null;
  motivo: string;
}) {
  const t = useT();
  const send = useSendMessage();
  const [escolhido, setEscolhido] = useState("");
  const [valores, setValores] = useState<Record<string, string>>({});
  /** Chaves cujo valor o operador pediu para salvar no modelo. */
  const [salvar, setSalvar] = useState<Record<string, boolean>>({});
  const qc = useQueryClient();

  const fonte = fonteDeTemplates(provider);
  const { data } = useQuery({
    // A chave inclui a fonte: sem isso, trocar de conversa entre canais serviria
    // a lista em cache do canal anterior, e o operador mandaria um modelo que …
    queryKey: ["templates-da-conversa", fonte],
    enabled: fonte !== null,
    queryFn: async () =>
      apiClient.get<{ data: { templates: ModeloAprovado[] } }>(rotaDeTemplates(fonte!)),
    staleTime: 30_000,
  });

  const aprovados = useMemo(
    () => (data?.data.templates ?? []).filter((tpl) => tpl.status?.toUpperCase() === "APPROVED"),
    [data],
  );

  const atual = aprovados.find((tpl) => `${tpl.name}|${tpl.language}` === escolhido) ?? null;
  const slots = atual?.slots ?? [];
  // O botão espera o formulário inteiro. A mesma checagem que `missingSlots`
  // faz no servidor, feita antes do clique:
  const faltando = slots.filter((s) => !(valores[s.valueKey] ?? "").trim());

  // A prévia é remontada a cada tecla — é ela que mostra o resultado do
  // preenchimento ENQUANTO ele acontece (#2446).
  const previa = atual
    ? renderTemplatePreview(atual.components ?? [], valores, {
        name: atual.name,
        language: atual.language,
      })
    : null;

  /** Trocar de modelo zera os valores (chave de um não vale para o outro) e traz os salvos. */
  function escolher(valor: string) {
    setEscolhido(valor);
    const modelo = aprovados.find((tpl) => `${tpl.name}|${tpl.language}` === valor);
    setValores({ ...(modelo?.savedValues ?? {}) });
    setSalvar({});
  }

  /** Grava no modelo os links marcados. Falhar aqui não desfaz o envio, só avisa. */
  function salvarNoModelo(modelo: ModeloAprovado, enviados: Record<string, string>) {
    const aSalvar = Object.fromEntries(
      Object.keys(salvar)
        .filter((chave) => salvar[chave])
        .map((chave) => [chave, enviados[chave] ?? ""]),
    );
    if (Object.keys(aSalvar).length === 0) return;
    apiClient
      .patch(rotaDeTemplates(fonte!), {
        name: modelo.name,
        language: modelo.language,
        values: aSalvar,
      })
      .then(() => qc.invalidateQueries({ queryKey: ["templates-da-conversa", fonte] }))
      .catch(() => toast.error(t("The template was sent, but I couldn't save the link to it.")));
  }

  function enviar() {
    if (!atual) return;
    const modelo = atual;
    const enviados = valores;
    send.mutate(
      {
        conversation_id: conversationId,
        type: "template",
        template_name: atual.name,
        template_language: atual.language,
        // `sendMessageSchema` exige `body`, `media_url` ou `media_storage_path`.
        body: textoDoModelo(atual),
        template_values: valores,
      },
      {
        // A rota grava a linha ANTES de tentar o transporte e, quando o envio
        // falha, atualiza a MESMA linha para `failed` e devolve 200 com ela. …
        onSuccess: (res) => {
          const enviada = res.data;
          if (enviada?.status === "failed") {
            toast.error(t("Couldn't send the template."), { description: motivoDaFalhaDaMensagem(enviada, t) });
            return;
          }
          salvarNoModelo(modelo, enviados);
          setEscolhido("");
          setValores({});
          setSalvar({});
          toast.success(t("Template sent — the window reopens when the client replies."));
        },
        onError: (e: unknown) =>
          toast.error(e instanceof Error ? e.message : t("Couldn't send the template.")),
      },
    );
  }

  if (!fonte) return <p role="status" className="border-t px-4 py-3 text-sm text-muted-foreground">{motivo}</p>;

  return (
    <div className="border-t border-amber-300 bg-amber-50/60 px-4 py-3 dark:border-amber-800/60 dark:bg-amber-950/30">
      <p className="mb-2 text-xs text-amber-900 dark:text-amber-200">{motivo}</p>

      {aprovados.length === 0 ? (
        // Sem modelo aprovado não há saída por aqui, e dizer isso é melhor que
        // um seletor vazio que se lê como "ainda não carregou".
        <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
          {t("No approved template yet. Create one in")} <strong>{t("Connections → Templates")}</strong>{" "}
          {t("and send it once the platform approves it.")}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={escolhido}
            onChange={(e) => escolher(e.target.value)}
            disabled={send.isPending}
            aria-label={t("Approved template")}
            className={cn(
              // 16px e 44px no toque: o Safari do iPhone amplia a página ao
              // focar campo com fonte menor (F2).
              "h-11 min-w-[16rem] flex-1 rounded-md border border-input bg-background px-2 text-base md:text-sm lg:h-9",
              "focus:outline-hidden focus:ring-1 focus:ring-ring",
            )}
          >
            <option value="">{t("Choose an approved template…")}</option>
            {aprovados.map((tpl) => (
              <option key={`${tpl.name}|${tpl.language}`} value={`${tpl.name}|${tpl.language}`}>
                {tpl.name} ({tpl.language})
                {(tpl.slots?.length ?? 0) > 0 ? ` · ${tpl.slots!.length} ${t("parameter(s)")}` : ""}
              </option>
            ))}
          </select>
          {/* Desabilitado enquanto faltar valor: é a mesma conta que o servidor
              refaz em `missingSlots`, adiantada para antes do clique. */}
          <Button
            type="button"
            size="sm"
            onClick={enviar}
            disabled={!atual || faltando.length > 0 || send.isPending}
          >
            {send.isPending ? t("Sending…") : t("Send template")}
          </Button>
        </div>
      )}

      {/* A prévia vem ANTES dos campos: escolher o modelo mostra na hora como a
          mensagem vai ficar para o cliente, e os `{{n}}` destacados dizem o que
          ainda falta preencher — a pergunta que antes só se respondia depois do
          envio, na bolha da conversa (#2446). */}
      {previa && <PreviaDoModelo previa={previa} />}

      {slots.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          {slots.map((slot) => (
            <label key={slot.valueKey} className="flex flex-col gap-1">
              <span className="text-[11px] text-amber-900/80 dark:text-amber-200/80">
                {rotuloDoSlot(slot, t)}
              </span>
              <input
                type={ehMidia(slot) ? "url" : "text"}
                value={valores[slot.valueKey] ?? ""}
                onChange={(e) =>
                  setValores((v) => ({ ...v, [slot.valueKey]: e.target.value }))
                }
                disabled={send.isPending}
                placeholder={ehMidia(slot) ? "https://…" : ""}
                className={cn(
                  "h-11 rounded-md border border-input bg-background px-2 text-base md:text-sm lg:h-9",
                  "focus:outline-hidden focus:ring-1 focus:ring-ring",
                )}
              />
              {ehMidia(slot) && atual?.savedValues !== undefined && (
                <span className="flex items-center gap-1.5 text-[11px] text-amber-900/80 dark:text-amber-200/80">
                  <input
                    type="checkbox"
                    checked={salvar[slot.valueKey] ?? false}
                    onChange={(e) =>
                      setSalvar((v) => ({ ...v, [slot.valueKey]: e.target.checked }))
                    }
                    disabled={send.isPending}
                    aria-label={t("Save this link to the template")}
                  />
                  {t("Save this link to the template")}
                  {atual.savedValues[slot.valueKey] ? ` · ${t("there's already a saved link")}` : ""}
                </span>
              )}
            </label>
          ))}
          {/* Por que pedir o link se a imagem já está no modelo: o que a Meta
              guarda na aprovação é só a AMOSTRA. No disparo ela exige o
              parâmetro de novo, sempre — sem ele vem `132012 Format mismatch,
              expected IMAGE, received UNKNOWN`. */}
          {slots.some(ehMidia) && (
            <p className="text-[11px] text-amber-900/70 dark:text-amber-200/70">
              {t("The template's media comes in through a public link — the platform downloads the file when it's sent.")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

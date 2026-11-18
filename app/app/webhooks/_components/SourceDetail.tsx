"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { formatDistanceToNowStrict } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { copyToClipboard } from "@/lib/clipboard";
import { Copy, Trash, CaretDown, PencilSimple, Check, X } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import {
  useDeleteWebhookSource,
  useUpdateWebhookSource,
  useWebhookSourceEvents,
  type WebhookSourceRow,
} from "@/hooks/webhooks/useWebhookSources";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { HEADER_ASSINATURA_DE_ENTRADA } from "@/lib/webhooks/assinatura";
import {
  gerarHtmlDoFormulario,
  webhookFormFieldsSchema,
  type WebhookFormField,
} from "@/lib/webhooks/formulario";
import { useT } from "@/hooks/i18n/useT";
import { WebhookFormFieldsEditor } from "./WebhookFormFieldsEditor";
import { LeadAdsDaMeta } from "./LeadAdsDaMeta";

interface Props {
  source: WebhookSourceRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function publicUrl(pathToken: string): string {
  // window.location.origin > env: NEXT_PUBLIC_APP_URL é inlined no build e num
  // Docker self-host fica congelada no placeholder do Dockerfile — a origem da
  // página é o único valor confiável em runtime.
  const base =
    typeof window !== "undefined"
      ? window.location.origin
      : (process.env.NEXT_PUBLIC_APP_URL ?? "");
  return `${base}/api/v1/webhooks/in/${pathToken}`;
}

function formSnippet(url: string, fields: readonly WebhookFormField[], t: (texto: string) => string): string {
  return gerarHtmlDoFormulario(url, fields, {
    nome: t("Your name"),
    telefone: t("Your WhatsApp"),
    email: t("Your email"),
    enviar: t("I want to be contacted"),
    selecione: t("Select an option"),
  });
}

/**
 * O snippet acompanha a assinatura: com ela ligada, um `curl` sem o cabeçalho
 * leva 401, e esta seção existe justamente para ensinar a integrar. Copiar daqui
 * um exemplo que a própria fonte recusa é a pior primeira impressão possível.
 */
function curlSnippet(url: string, comAssinatura: boolean, t: (texto: string) => string): string {
  const assinatura = comAssinatura
    ? `\\\n  -H '${HEADER_ASSINATURA_DE_ENTRADA}: ${t("<HMAC-SHA256 of the body, in hex, with your secret>")}' `
    : "";
  return `curl -X POST ${url} \\\n  -H 'Content-Type: application/json' ${assinatura}\\\n  -d '{"nome":"...","telefone":"..."}'`;
}

async function copy(text: string, label: string, t: (texto: string) => string): Promise<void> {
  const ok = await copyToClipboard(text);
  if (ok) toast.success(label);
  else toast.error(t("Couldn't copy — select and copy manually."));
}

function relativeReceivedAt(iso: string, locale: Locale): string {
  return formatDistanceToNowStrict(new Date(iso), { addSuffix: true, locale: locale });
}

/**
 * 32 bytes em hex (64 caracteres), pelo CSPRNG do navegador.
 *
 * `crypto.getRandomValues` e não `Math.random`: o valor é um segredo de
 * autenticação, e `Math.random` é previsível por construção. Não é
 * `crypto.randomUUID` pelo mesmo motivo de `lib/random-id.ts` — ele não existe
 * fora de secure context, e um self-host em `http://IP` é exatamente onde esta
 * tela roda.
 */
function gerarSecretHex(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function SourceDetail({ source, open, onOpenChange }: Props) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const update = useUpdateWebhookSource();
  const del = useDeleteWebhookSource();
  const { data: eventsRes, refetch: refetchEvents } = useWebhookSourceEvents(
    open ? source.id : null,
  );
  const [autorizacaoIA, setAutorizacaoIA] = React.useState<{ id: string; ativa: boolean } | null>(null);
  const autorizaIA = autorizacaoIA?.id === source.id ? autorizacaoIA.ativa : source.authorize_ai_on_capture;
  /**
   * A opção do #2316, com o mesmo cuidado de estado das outras: `source` é
   * snapshot, então a resposta do PATCH é o dado mais fresco que esta tela
   * alcança — e o id junto evita pintar o estado de uma fonte no painel de
   * outra.
   */
  const [atualizacaoDeCard, setAtualizacaoDeCard] = React.useState<{ id: string; ativa: boolean } | null>(null);
  const atualizaCard =
    atualizacaoDeCard?.id === source.id
      ? atualizacaoDeCard.ativa
      : source.update_existing_lead_on_capture;
  /**
   * A opção do #3101, com o mesmo cuidado de estado das irmãs: a resposta do
   * PATCH é o dado mais fresco que esta tela alcança (`source` é snapshot), e o
   * id junto evita pintar o estado de uma fonte no painel de outra.
   */
  const [reusoDoCardAberto, setReusoDoCardAberto] = React.useState<{ id: string; ativa: boolean } | null>(null);
  const reusaCardAberto =
    reusoDoCardAberto?.id === source.id
      ? reusoDoCardAberto.ativa
      : source.reuse_open_lead_on_capture;
  const [testing, setTesting] = React.useState(false);
  const [testOk, setTestOk] = React.useState(false);
  const [formFields, setFormFields] = React.useState<WebhookFormField[]>(source.form_fields ?? []);
  const [savedFormFields, setSavedFormFields] = React.useState<WebhookFormField[]>(source.form_fields ?? []);
  const sourceIdDosCampos = React.useRef(source.id);
  const sourceIdDoNome = React.useRef(source.id);
  const [nomeFonteSalvo, setNomeFonteSalvo] = React.useState(source.name);
  const [nomeFonteRascunho, setNomeFonteRascunho] = React.useState(source.name);
  const [editandoNome, setEditandoNome] = React.useState(false);
  const podeGerirWebhooks = usePermission("webhooks.manage");
  /**
   * `source` é um SNAPSHOT: `SourcesTab` guarda o objeto da lista num estado e
   * o passa por prop, então invalidar a query não reescreve esta prop enquanto
   * o painel está aberto. A resposta do PATCH é o dado mais fresco que esta
   * tela alcança — e os dois estados abaixo carregam o id da fonte junto para
   * não pintarem o estado de uma fonte no painel de outra.
   */
  const [assinatura, setAssinatura] = React.useState<{ id: string; ativa: boolean } | null>(null);
  /**
   * O plaintext vive AQUI e em nenhum outro lugar: some ao fechar o painel.
   *
   * O "nenhum outro lugar" só é verdade porque a mutação zera o `gcTime`
   * (`hooks/webhooks/useWebhookSources.ts`) — sem isso o TanStack guardaria as
   * `variables`, o segredo entre elas, no cache global por mais cinco minutos.
   */
  const [revelado, setRevelado] = React.useState<{ id: string; valor: string } | null>(null);

  const url = publicUrl(source.path_token);
  const events = eventsRes?.data ?? [];
  const temAssinatura = assinatura?.id === source.id ? assinatura.ativa : source.has_secret;
  const secretRevelado = revelado?.id === source.id ? revelado.valor : null;
  const formFieldsDirty = JSON.stringify(formFields) !== JSON.stringify(savedFormFields);

  const aplicarSecret = (secret: string | null, aviso: string) =>
    update.mutate(
      { id: source.id, secret },
      {
        onSuccess: (res) => {
          setAssinatura({ id: source.id, ativa: res.data.has_secret });
          // Nunca o valor no toast: ele sobrevive à troca de tela e ao print.
          setRevelado(secret === null ? null : { id: source.id, valor: secret });
          toast.success(aviso);
        },
      },
    );
  React.useEffect(() => {
    if (sourceIdDosCampos.current === source.id) return;
    sourceIdDosCampos.current = source.id;
    const fields = source.form_fields ?? [];
    setFormFields(fields);
    setSavedFormFields(fields);
  }, [source.id, source.form_fields]);

  React.useEffect(() => {
    if (sourceIdDoNome.current === source.id) return;
    sourceIdDoNome.current = source.id;
    setNomeFonteSalvo(source.name);
    setNomeFonteRascunho(source.name);
    setEditandoNome(false);
  }, [source.id, source.name]);

  const salvarNomeFonte = async () => {
    const nome = nomeFonteRascunho.trim();
    if (!nome) {
      toast.error(t("Enter a name for the source."));
      return;
    }
    try {
      const res = await update.mutateAsync({ id: source.id, name: nome });
      setNomeFonteSalvo(res.data.name);
      setNomeFonteRascunho(res.data.name);
      setEditandoNome(false);
      toast.success(t("Source name updated."));
    } catch {
      /* erro já mostrado pelo showApiError */
    }
  };

  const salvarCamposDoFormulario = async () => {
    const normalizados = formFields.map((field) => ({
      ...field,
      ...(field.type === "select"
        ? { options: (field.options ?? []).map((option) => option.trim()).filter(Boolean) }
        : {}),
    }));
    const parsed = webhookFormFieldsSchema.safeParse(normalizados);
    if (!parsed.success) {
      toast.error(t(parsed.error.issues[0]?.message ?? "Review the form fields."));
      return;
    }
    try {
      const res = await update.mutateAsync({ id: source.id, form_fields: parsed.data });
      const fields = res.data.form_fields ?? parsed.data;
      setFormFields(fields);
      setSavedFormFields(fields);
      toast.success(t("Form questions saved."));
    } catch {
      /* erro já mostrado pelo showApiError */
    }
  };

  const sendTestLead = async () => {
    setTesting(true);
    setTestOk(false);
    try {
      // URL relativa de propósito: o teste bate no host que está servindo a
      // página, mesmo que NEXT_PUBLIC_APP_URL (usada na URL exibida p/ forms
      // externos) esteja desalinhada num self-host atrás de proxy.
      const res = await fetch(`/api/v1/webhooks/in/${source.path_token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: "Lead de Teste",
          telefone: "11999990000",
          utm_source: "teste",
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        toast.error(
          t(
            body?.error?.message ??
              "It didn't work. Check that the source is active and that the pipeline/stage still exist.",
          ),
        );
        return;
      }
      toast.success(t("It worked! A test lead entered your pipeline."));
      setTestOk(true);
      void refetchEvents();
    } catch {
      toast.error(t("We couldn't reach the address. Check your internet connection and try again."));
    } finally {
      setTesting(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(aberto) => {
        // Fechou, o plaintext morre — não há segunda chance de ver, e é assim
        // que se promete que ele não fica pendurado na tela.
        if (!aberto) setRevelado(null);
        onOpenChange(aberto);
      }}
    >
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <div className="flex items-center gap-2">
            {editandoNome ? (
              <>
                <SheetTitle className="sr-only">{nomeFonteSalvo}</SheetTitle>
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Input
                    aria-label={t("Source name")}
                    autoFocus
                    value={nomeFonteRascunho}
                    maxLength={120}
                    onChange={(event) => setNomeFonteRascunho(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void salvarNomeFonte();
                      }
                      if (event.key === "Escape") {
                        setNomeFonteRascunho(nomeFonteSalvo);
                        setEditandoNome(false);
                      }
                    }}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    aria-label={t("Save name")}
                    disabled={update.isPending || !nomeFonteRascunho.trim()}
                    onClick={() => void salvarNomeFonte()}
                  >
                    <Check />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={t("Cancel name editing")}
                    disabled={update.isPending}
                    onClick={() => {
                      setNomeFonteRascunho(nomeFonteSalvo);
                      setEditandoNome(false);
                    }}
                  >
                    <X />
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                <SheetTitle>{nomeFonteSalvo}</SheetTitle>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={t("Edit source name")}
                  disabled={!podeGerirWebhooks || update.isPending}
                  onClick={() => {
                    setNomeFonteRascunho(nomeFonteSalvo);
                    setEditandoNome(true);
                  }}
                >
                  <PencilSimple />
                </Button>
              </div>
            )}
            <Badge variant={source.is_active ? "success" : "neutral"}>
              {source.is_active ? t("Active") : t("Paused")}
            </Badge>
          </div>
          <SheetDescription>
            {t("Every submission to the address below automatically becomes a lead in your pipeline.")}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-6 space-y-6">
          <section className="space-y-2">
            <p className="text-sm font-medium text-text">{t("Source address")}</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded-sm border border-border bg-muted px-3 py-2 text-xs">
                {url}
              </code>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label={t("Copy address")}
                onClick={() => copy(url, t("Address copied."), t)}
              >
                <Copy aria-hidden />
              </Button>
            </div>
          </section>

          <section className="space-y-2 rounded-sm border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="authorize-ai-on-capture" className="block text-sm font-medium text-text">
                {t("Authorize AI for leads from this form")}
              </label>
              <Switch id="authorize-ai-on-capture" checked={Boolean(autorizaIA)}
                disabled={!podeGerirWebhooks || update.isPending || (!temAssinatura && !autorizaIA)}
                onCheckedChange={(ativa) => update.mutate(
                  { id: source.id, authorize_ai_on_capture: ativa },
                  { onSuccess: (res) => setAutorizacaoIA({ id: source.id, ativa: res.data.authorize_ai_on_capture }) },
                )} />
            </div>
            <p className="text-sm text-muted-foreground">
              {t("Only authorizes new completed submissions with explicit consent for automated support. Does not resume blocked contacts or human support. The agent and channel must be configured for support.")}
            </p>
            {!temAssinatura && <p className="text-sm text-muted-foreground">
              {t("Configure the source signature before authorizing AI. To remove the signature, first turn off AI authorization.")}
            </p>}
            <p className="text-sm text-muted-foreground">
              {t("The integration must send external_id, ai_service_consent: true, submission_status: completed, and ai_service_consent_version with the accepted notice version. Accepting only the privacy policy does not authorize AI. Without external_id, the submission neither grants nor renews authorization; resending with the same external_id does not authorize again. A refusal (false) in a complete, valid submission revokes, even without external_id.")}
            </p>
          </section>

          <section className="space-y-2 rounded-sm border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="update-existing-lead-on-capture" className="block text-sm font-medium text-text">
                {t("Update the card when a submission repeats the same record")}
              </label>
              <Switch id="update-existing-lead-on-capture" checked={Boolean(atualizaCard)}
                disabled={!podeGerirWebhooks || update.isPending || (!temAssinatura && !atualizaCard)}
                onCheckedChange={(ativa) => update.mutate(
                  { id: source.id, update_existing_lead_on_capture: ativa },
                  { onSuccess: (res) => setAtualizacaoDeCard({ id: source.id, ativa: res.data.update_existing_lead_on_capture }) },
                )} />
            </div>
            <p className="text-sm text-muted-foreground">
              {t("Only for system-to-system integrations: when on, a submission with the same external_id that brings new data updates this source's card — the fields, the title and the stage requested in stage, always forward. When off, the default, a repeated submission is still treated as a resend and nothing on the card changes, not even what the team fixed by hand.")}
            </p>
            {!temAssinatura && <p className="text-sm text-muted-foreground">
              {t("Set up the source signature before letting the integration update the card. To remove the signature, first turn off updating by external_id.")}
            </p>}
          </section>

          <section className="space-y-2 rounded-sm border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="reuse-open-lead-on-capture" className="block text-sm font-medium text-text">
                {t("Reuse the contact's open card")}
              </label>
              <Switch id="reuse-open-lead-on-capture" checked={Boolean(reusaCardAberto)}
                disabled={!podeGerirWebhooks || update.isPending || (!temAssinatura && !reusaCardAberto)}
                onCheckedChange={(ativa) => update.mutate(
                  { id: source.id, reuse_open_lead_on_capture: ativa },
                  { onSuccess: (res) => setReusoDoCardAberto({ id: source.id, ativa: res.data.reuse_open_lead_on_capture }) },
                )} />
            </div>
            <p className="text-sm text-muted-foreground">
              {t("Only for sources with a signature: when on, a submission from someone who already has an open card in this pipeline updates that card — the new fields and the source's stage, always forward — instead of opening a second card. When off, the default, each submission still becomes a new card.")}
            </p>
            {!temAssinatura && <p className="text-sm text-muted-foreground">
              {t("Set up the source signature before reusing the contact's open card. To remove the signature, first turn off reusing the open card.")}
            </p>}
          </section>

          <LeadAdsDaMeta source={source} />

          <section className="space-y-2">
            <p className="text-sm font-medium text-text">{t("Customize form questions")}</p>
            <p className="text-xs text-muted-foreground">
              {t("Additional answers are saved in the lead's custom fields and this capture's history. The checkbox sends yes or no; the list lets the person choose one option.")}
            </p>
            <WebhookFormFieldsEditor fields={formFields} onChange={setFormFields} />
            <Button
              type="button"
              variant="secondary"
              disabled={!formFieldsDirty || update.isPending}
              onClick={() => void salvarCamposDoFormulario()}
            >
              {update.isPending ? t("Saving…") : t("Save questions")}
            </Button>
          </section>
          <section className="space-y-2">
            <p className="text-sm font-medium text-text">
              {t("Form ready to paste into your site")}
            </p>
            <Textarea readOnly rows={Math.min(24, 8 + formFields.length * 3)} value={formSnippet(url, formFields, t)} className="font-mono text-xs" />
            <Button
              type="button"
              variant="secondary"
              onClick={() => copy(formSnippet(url, formFields, t), t("Form copied."), t)}
            >
              <Copy /> {t("Copy form")}
            </Button>
          </section>

          <section className="space-y-2 rounded-sm border border-border">
            <details className="group p-3">
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium text-text">
                {t("How to connect it in your case")}
                <CaretDown className="transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-3 space-y-4 text-sm text-muted-foreground">
                <div>
                  <p className="font-medium text-text">Elementor Pro</p>
                  <p>
                    {t(
                      'Under "Actions after submission", add "Webhook" and paste the address above into "Webhook URL".',
                    )}
                  </p>
                </div>
                <div>
                  <p className="font-medium text-text">JetFormBuilder</p>
                  <p>
                    {t('Add the "Call Webhook" action to the form and paste the address above.')}
                  </p>
                </div>
                <div>
                  <p className="font-medium text-text">WordPress</p>
                  <p>
                    {t(
                      'Paste the address above into the "Action" field (or "Submit URL") of your form.',
                    )}
                  </p>
                </div>
                <div>
                  <p className="font-medium text-text">Zapier / n8n</p>
                  <p>{t('Use the "Webhooks" action → POST, pointing to the address above.')}</p>
                </div>
                <div>
                  <p className="font-medium text-text">{t("Your own form")}</p>
                  <p>{t("Use the ready-made HTML above — it already points to the right address.")}</p>
                </div>
              </div>
            </details>
          </section>

          <details className="rounded-sm border border-border p-3">
            <summary className="cursor-pointer list-none text-sm font-medium text-text">
              {t("For developers")}
            </summary>
            <pre className="mt-3 overflow-x-auto rounded-sm bg-muted p-3 text-xs">
              <code>{curlSnippet(url, temAssinatura, t)}</code>
            </pre>
          </details>

          <section className="space-y-3">
            <Button type="button" onClick={sendTestLead} disabled={testing || temAssinatura}>
              {testing ? t("Sending…") : t("Send test lead")}
            </Button>
            {temAssinatura ? (
              // O navegador não tem o secret — e não deve ter. Um teste daqui
              // levaria 401 e leria como "a fonte está quebrada".
              <p className="text-xs text-muted-foreground">
                {t("With the signature on, test from the system that sends the data.")}
              </p>
            ) : null}
            {testOk ? (
              <p className="text-sm">
                <Link href="/app/kanban" className="text-accent underline underline-offset-4">
                  {t("View in Kanban")}
                </Link>
              </p>
            ) : null}
          </section>

          <section className="space-y-3 rounded-sm border border-border p-3">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-text">{t("Signature (HMAC)")}</p>
              {/* "Ligada", e não "Ativa": o cabeçalho do painel já tem uma badge
                  "Ativa/Pausada" para a FONTE, e duas badges com a mesma palavra
                  no mesmo painel falam de duas coisas diferentes. */}
              <Badge variant={temAssinatura ? "success" : "neutral"}>
                {temAssinatura ? t("On") : t("Off")}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "Without a signature, anyone who finds the address can create leads. With it, the sender signs the raw request body with HMAC-SHA256 and sends the result in hexadecimal — plain hex, no prefix — in this header:",
              )}{" "}
              {/* O nome sai da constante, e não de uma string aqui: ele é
                  contrato de fio (lib/webhooks/assinatura.ts), e a mesma
                  constante é a que a rota de entrada confere. */}
              <code className="rounded-sm bg-muted px-1 py-0.5">
                {HEADER_ASSINATURA_DE_ENTRADA}
              </code>
            </p>

            {secretRevelado ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  {/* `break-all`, não `truncate`: é a única vez que este valor
                      aparece, e um "…" no fim esconde metade de um segredo que
                      não volta. Quem copia à mão precisa vê-lo inteiro. */}
                  <code className="flex-1 break-all rounded-sm border border-border bg-muted px-3 py-2 text-xs">
                    {secretRevelado}
                  </code>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    aria-label={t("Copy secret")}
                    onClick={() => copy(secretRevelado, t("Secret copied."), t)}
                  >
                    <Copy aria-hidden />
                  </Button>
                </div>
                <p className="text-xs text-error">
                  {t("Save it now. It won't be shown again.")}
                </p>
              </div>
            ) : null}

            {podeGerirWebhooks ? (
              <div className="flex flex-wrap gap-2">
                {temAssinatura ? (
                  <>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button type="button" variant="secondary" disabled={update.isPending}>
                          {t("Change secret")}
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>{t("Change this source's secret?")}</AlertDialogTitle>
                          <AlertDialogDescription>
                            {t(
                              "Integrations that use the current secret will stop working until they are updated.",
                            )}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                          <AlertDialogAction
                            disabled={update.isPending}
                            onClick={() => aplicarSecret(gerarSecretHex(), t("Secret changed."))}
                          >
                            {t("Switch")}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>

                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button type="button" variant="secondary" disabled={update.isPending}>
                          {t("Remove secret")}
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            {t("Remove this source's signature?")}
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            {t(
                              "The address goes back to accepting unsigned submissions — only the secret address protects it.",
                            )}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                          <AlertDialogAction
                            disabled={update.isPending}
                            onClick={() => aplicarSecret(null, t("Signature removed."))}
                          >
                            {t("Remove")}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </>
                ) : (
                  <Button
                    type="button"
                    disabled={update.isPending}
                    onClick={() => aplicarSecret(gerarSecretHex(), t("Signature turned on."))}
                  >
                    {t("Generate secret")}
                  </Button>
                )}
              </div>
            ) : null}
          </section>

          <section className="space-y-2">
            <p className="text-sm font-medium text-text">{t("Latest received")}</p>
            {events.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("Nothing has arrived here yet.")}
              </p>
            ) : (
              <ul className="space-y-1">
                {events.map((ev) => (
                  <li key={ev.id} className="flex items-center gap-2 text-sm">
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        ev.valid_signature === false ? "bg-error" : "bg-success",
                      )}
                    />
                    <span className="text-muted-foreground">
                      {relativeReceivedAt(ev.created_at, localeDaData)}
                    </span>
                    {ev.valid_signature === false ? (
                      <span className="text-xs text-error">{t("invalid signature")}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="flex items-center justify-between rounded-sm border border-border p-3">
            <div>
              <p className="text-sm font-medium text-text">{t("Active source")}</p>
              <p className="text-xs text-muted-foreground">
                {t("Paused, it stops accepting new submissions.")}
              </p>
            </div>
            <Switch
              checked={source.is_active}
              disabled={update.isPending}
              onCheckedChange={(checked) =>
                update.mutate(
                  { id: source.id, is_active: checked },
                  {
                    onSuccess: () =>
                      toast.success(checked ? t("Source activated.") : t("Source paused.")),
                  },
                )
              }
            />
          </section>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="destructive">
                <Trash /> {t("Delete source")}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("Delete this source?")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t(
                    "The address stops working immediately. Leads already received stay in your pipeline — only future capture is stopped. This action can't be undone.",
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={async () => {
                    await del.mutateAsync(source.id);
                    toast.success(t("Source deleted."));
                    onOpenChange(false);
                  }}
                >
                  {t("Delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </SheetContent>
    </Sheet>
  );
}

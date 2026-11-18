"use client";

import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useUpdateWebhookSource, type WebhookSourceRow } from "@/hooks/webhooks/useWebhookSources";
import { copyToClipboard } from "@/lib/clipboard";
import { Copy } from "@/lib/ui/icons";

/** O que a tela sabe da fonte depois do último PATCH; o id evita pintar outra fonte. */
interface EstadoDaMeta {
  id: string;
  paginaId: string | null;
  temToken: boolean;
  buscaLigada: boolean;
}

/**
 * A porta dos formulários de anúncio da Meta, dentro da fonte (issue #3768, doc 300).
 *
 * Três campos: a página, o token da página e a chave que liga a busca das
 * respostas. Tudo é de quem ADMINISTRA (o PATCH cobra `admin`); os demais papéis
 * veem o estado e não mexem. O token vai de ida e nunca volta — a tela só sabe
 * que ele existe, como já é com o segredo da assinatura.
 */
export function LeadAdsDaMeta({ source }: { source: WebhookSourceRow }) {
  const t = useT();
  const update = useUpdateWebhookSource();
  const podeAdministrar = usePermission("settings.write");
  const [salvo, setSalvo] = React.useState<EstadoDaMeta | null>(null);
  const estado: EstadoDaMeta =
    salvo?.id === source.id
      ? salvo
      : {
          id: source.id,
          paginaId: source.meta_page_id ?? null,
          temToken: Boolean(source.has_meta_page_token),
          buscaLigada: Boolean(source.meta_lead_retrieval),
        };
  const [pagina, setPagina] = React.useState(estado.paginaId ?? "");
  const [token, setToken] = React.useState("");
  const idDoRascunho = React.useRef(source.id);
  React.useEffect(() => {
    if (idDoRascunho.current === source.id) return;
    idDoRascunho.current = source.id;
    setPagina(source.meta_page_id ?? "");
    setToken("");
  }, [source.id, source.meta_page_id]);

  const base = typeof window !== "undefined" ? window.location.origin : "";
  const endereco = `${base}/api/v1/webhooks/meta-lead-ads/${source.path_token}`;

  const aplicar = (
    corpo: { meta_page_id?: string | null; meta_page_token?: string | null; meta_lead_retrieval?: boolean },
    aviso: string,
  ) =>
    update.mutate(
      { id: source.id, ...corpo },
      {
        onSuccess: (res) => {
          setSalvo({
            id: source.id,
            paginaId: res.data.meta_page_id ?? null,
            temToken: Boolean(res.data.has_meta_page_token),
            buscaLigada: Boolean(res.data.meta_lead_retrieval),
          });
          setPagina(res.data.meta_page_id ?? "");
          setToken("");
          toast.success(aviso);
        },
      },
    );

  const paginaDigitada = pagina.trim();
  const tokenDigitado = token.trim();
  const mudouPagina = paginaDigitada !== (estado.paginaId ?? "");

  return (
    <section className="space-y-3 rounded-sm border border-border p-3">
      <div className="space-y-1">
        <p className="text-sm font-medium text-text">{t("Meta ad forms")}</p>
        <p className="text-xs text-muted-foreground">
          {t(
            "Leads from Facebook and Instagram ad forms enter this pipeline. In the Meta developer dashboard, register the address below as the destination for the Page's notifications (leadgen field) and then paste the page token here.",
          )}
        </p>
      </div>

      <div className="flex items-center gap-2">
        <code className="flex-1 truncate rounded-sm border border-border bg-muted px-3 py-2 text-xs">
          {endereco}
        </code>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          aria-label={t("Copy address for Meta")}
          onClick={async () => {
            if (await copyToClipboard(endereco)) toast.success(t("Address copied."));
            else toast.error(t("Couldn't copy — select and copy manually."));
          }}
        >
          <Copy />
        </Button>
      </div>

      {podeAdministrar ? (
        <>
          <div className="space-y-1">
            <label htmlFor="meta-page-id" className="block text-sm text-text">
              {t("Facebook Page (id)")}
            </label>
            <Input
              id="meta-page-id"
              inputMode="numeric"
              value={pagina}
              placeholder={t("Blank: we use the token's page")}
              onChange={(e) => setPagina(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="meta-page-token" className="block text-sm text-text">
              {t("Page token")}
            </label>
            <Input
              id="meta-page-token"
              type="password"
              autoComplete="off"
              value={token}
              placeholder={
                estado.temToken ? t("Token saved. Paste another one only to replace it.") : t("Paste the page token")
              }
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={update.isPending || (!tokenDigitado && !mudouPagina)}
              onClick={() =>
                aplicar(
                  {
                    meta_page_id: paginaDigitada || null,
                    ...(tokenDigitado ? { meta_page_token: tokenDigitado } : {}),
                  },
                  t("Page and token saved."),
                )
              }
            >
              {t("Save page and token")}
            </Button>
            {estado.temToken ? (
              <Button
                type="button"
                variant="secondary"
                disabled={update.isPending}
                onClick={() =>
                  aplicar(
                    { meta_page_token: null, meta_page_id: null, meta_lead_retrieval: false },
                    t("Token removed."),
                  )
                }
              >
                {t("Remove token")}
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {estado.paginaId
            ? `${t("Linked page:")} ${estado.paginaId}`
            : t("Only whoever manages the organization turns this option on.")}
        </p>
      )}

      <div className="flex items-center justify-between gap-3">
        <label htmlFor="meta-lead-retrieval" className="block text-sm font-medium text-text">
          {t("Fetch the answers from Meta")}
        </label>
        <Switch
          id="meta-lead-retrieval"
          checked={estado.buscaLigada}
          disabled={!podeAdministrar || update.isPending || (!estado.temToken && !estado.buscaLigada)}
          onCheckedChange={(ligada) =>
            aplicar(
              { meta_lead_retrieval: ligada },
              ligada ? t("Answer fetching on.") : t("Answer fetching off."),
            )
          }
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "Off, the default. Meta's notification arrives without the answers; when on, we fetch name, phone, email and the other answers with the page token. A lead that Meta notifies and doesn't come in shows up in Received leads of the source that owns the page, with the reason, even when it's paused. The exception is the source whose address was registered with Meta: when paused, it rejects notifications from all pages, without recording anything.",
        )}
      </p>
    </section>
  );
}

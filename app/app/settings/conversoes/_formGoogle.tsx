"use client";

/**
 * O formulário da conexão com o Google Ads.
 *
 * Diferente do irmão da Meta: não há campo de token. A credencial (refresh
 * token) chega pelo botão "Conectar com Google", que manda o admin para o
 * consentimento do Google (`/api/v1/plataformas-de-anuncio/google/connect`) —
 * esta tela só grava PARA ONDE reportar depois que a autorização já existe.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateGoogleAdsConnection } from "@/app/actions/settings/updateGoogleAdsConnection";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { EstadoDaConexaoGoogle } from "@/lib/plataformas-de-anuncio/google/estado-da-conexao";
import {
  CATEGORIAS_DE_CONVERSAO,
  type CategoriaDeConversao,
  type ModoDeValorDaVenda,
} from "@/lib/conversoes/regras-google";

import { CriarAcaoNoGoogle } from "./_criarAcaoGoogle";

const MODOS_DE_VALOR: Array<{ valor: ModoDeValorDaVenda; rotulo: string }> = [
  { valor: "quando_houver", rotulo: "Send the sale; the value is sent when it's filled in" },
  { valor: "obrigatorio", rotulo: "Only send sales with a value filled in" },
  { valor: "nunca", rotulo: "Always send the sale without a value" },
];

const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Check the fields: some value is not in the expected format.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization admin can change this connection.",
  mfa_required: "Confirm your second factor to save this change.",
  erro_ao_gravar: "Couldn't save right now. Try again in a moment.",
};

export function FormularioDeConversoesGoogle({
  estado,
  idioma,
  configurado,
  falta,
  dataManagerConfigurado = false,
  podeCriarAcao = false,
}: {
  estado: EstadoDaConexaoGoogle;
  /** Developer token na instalação — libera "Criar no Google". */
  podeCriarAcao?: boolean;
  idioma: Idioma;
  /** A instalação tem as três variáveis do Google Ads? Ver `config.ts`. */
  configurado: boolean;
  /** O que falta, PELO NOME — para a tela dizer em vez de só esconder o botão. */
  falta: string[];
  dataManagerConfigurado?: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [customerId, setCustomerId] = useState(estado.customerId ?? "");
  const [loginCustomerId, setLoginCustomerId] = useState(estado.loginCustomerId ?? "");
  const [conversionActionId, setConversionActionId] = useState(estado.conversionActionId ?? "");
  const [habilitada, setHabilitada] = useState(estado.habilitada);
  const [modoDeValor, setModoDeValor] = useState<ModoDeValorDaVenda>(
    estado.modoDeValorDaVenda ?? "obrigatorio",
  );
  const [categoriaDaVenda, setCategoriaDaVenda] = useState<CategoriaDeConversao>(
    (CATEGORIAS_DE_CONVERSAO.some((c) => c.valor === estado.categoriaDaVenda)
      ? estado.categoriaDaVenda
      : "PURCHASE") as CategoriaDeConversao,
  );
  const [enviarTelefone, setEnviarTelefone] = useState(estado.enviarTelefone ?? false);

  const api = estado.api ?? "data_manager";
  const linkDeConexao = `/api/v1/plataformas-de-anuncio/google/connect?api=${api}`;

  const podeSalvar = customerId.replace(/\D/g, "").length === 10;

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    startTransition(async () => {
      const resultado = await updateGoogleAdsConnection({
        customer_id: customerId,
        login_customer_id: loginCustomerId.trim() || null,
        conversion_action_id: conversionActionId.trim(),
        enabled: habilitada,
        purchase_value_mode: modoDeValor,
        purchase_category: categoriaDaVenda,
        send_hashed_phone: enviarTelefone,
      });

      if (resultado.ok) {
        toast.success(t("Connection saved."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "I couldn't save right now."));
    });
  }

  /*
   * Sem as credenciais da INSTALAÇÃO, o botão não existe — mesmo quando a
   * organização já conectou antes: sem elas o envio recusa toda venda
   * (`conversions.ts`), e mostrar o formulário diria que está tudo de pé. O
   * molde é o cartão da Agenda (`CartaoDaConexaoGoogle`): não é "você não
   * pode", é "esta instalação ainda não tem", e quem lê pode repassar o que
   * falta a quem instalou.
   */
  if (!configurado) {
    return (
      <Card className="p-6" data-testid="google-ads-nao-configurado">
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{t("Google Ads")}</h3>
          {api === "google_ads" && dataManagerConfigurado && (
            <a
              className="text-sm underline"
              href="/api/v1/plataformas-de-anuncio/google/connect?api=data_manager"
            >
              {t("Authorize new Google integration")}
            </a>
          )}
          <p className="text-sm text-muted-foreground">
            {t(
              "Sending conversions to Google Ads isn't available on this installation yet — it's nothing you did. Whoever installed the system needs to set up",
            )}
            {falta.length > 0 ? (
              <>
                {" "}
                <span data-testid="google-ads-o-que-falta" className="font-mono text-xs">
                  {falta.join(` ${t("and")} `)}
                </span>
              </>
            ) : (
              ` ${t("the credentials")}`
            )}
          </p>
        </div>
      </Card>
    );
  }

  if (!estado.temRefreshToken) {
    return (
      <Card className="p-6">
        <div className="flex flex-col gap-3">
          <h3 className="font-medium">{t("Google Ads")}</h3>
          {api === "google_ads" && dataManagerConfigurado && (
            <a
              className="text-sm underline"
              href="/api/v1/plataformas-de-anuncio/google/connect?api=data_manager"
            >
              {t("Authorize new Google integration")}
            </a>
          )}
          <p className="text-sm text-muted-foreground">
            {t(
              "Authorize access to the Google Ads account. After authorizing, tell us here which account and which conversion action will receive the sales.",
            )}
          </p>
          <a href={linkDeConexao}>
            <Button type="button">{t("Connect with Google")}</Button>
          </a>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <p className="text-sm text-muted-foreground">
          {t(
            api === "data_manager"
              ? "Current integration: Data Manager. Enable the Data Manager API in the Google Cloud project used for authorization. Confirmation may take a few minutes."
              : "Previous Google Ads integration. New accounts may need to authorize the Data Manager API.",
          )}
        </p>
        <div className="flex items-center justify-between">
          <h3 className="font-medium">{t("Google Ads")}</h3>
          {api === "google_ads" && dataManagerConfigurado && (
            <a
              className="text-sm underline"
              href="/api/v1/plataformas-de-anuncio/google/connect?api=data_manager"
            >
              {t("Authorize new Google integration")}
            </a>
          )}
          <a href={linkDeConexao} className="text-xs underline underline-offset-2">
            {t("Reconnect")}
          </a>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="google_customer_id">{t("Ads account (Customer ID)")}</Label>
          <Input
            id="google_customer_id"
            inputMode="numeric"
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
            placeholder="123-456-7890"
          />
          <p className="text-xs text-muted-foreground">
            {t("10 digits. With or without hyphens — either way, we'll clean it up.")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="google_login_customer_id">{t("Manager account (optional)")}</Label>
          <Input
            id="google_login_customer_id"
            inputMode="numeric"
            value={loginCustomerId}
            onChange={(e) => setLoginCustomerId(e.target.value)}
            placeholder="123-456-7890"
          />
          <p className="text-xs text-muted-foreground">
            {t("Fill this in only if you access the account above through an MCC/manager account.")}
          </p>
        </div>

        <fieldset className="flex flex-col gap-4 rounded-md border p-4">
          <legend className="px-1 text-sm font-medium">{t("Sale (won deal)")}</legend>
          <div className="flex flex-col gap-2">
            <Label htmlFor="google_conversion_action_id">
              {t("Sale conversion action (ID)")}
            </Label>
            <div className="flex gap-2">
              <Input
                id="google_conversion_action_id"
                inputMode="numeric"
                value={conversionActionId}
                onChange={(e) => setConversionActionId(e.target.value.replace(/\D/g, ""))}
                placeholder="123456789"
              />
              <CriarAcaoNoGoogle
                idioma={idioma}
                habilitado={podeCriarAcao && estado.temRefreshToken && Boolean(estado.customerId)}
                nome="Venda"
                categoria={categoriaDaVenda}
                incluirEmConversoes
                onCriada={(id) => setConversionActionId(id)}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "Receives the purchase when the deal is marked as won. Leave it empty if you only want to send pipeline stages.",
              )}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="google_purchase_category">{t("Conversion category")}</Label>
            <select
              id="google_purchase_category"
              className="rounded-md border bg-background p-2 text-sm"
              value={categoriaDaVenda}
              onChange={(e) => setCategoriaDaVenda(e.target.value as CategoriaDeConversao)}
            >
              {CATEGORIAS_DE_CONVERSAO.map((c) => (
                <option key={c.valor} value={c.valor}>
                  {t(c.rotulo)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="google_purchase_value_mode">{t("Deal value")}</Label>
            <select
              id="google_purchase_value_mode"
              className="rounded-md border bg-background p-2 text-sm"
              value={modoDeValor}
              onChange={(e) => setModoDeValor(e.target.value as ModoDeValorDaVenda)}
            >
              {MODOS_DE_VALOR.map((m) => (
                <option key={m.valor} value={m.valor}>
                  {t(m.rotulo)}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {t(
                "With the value, Google can optimize for revenue and not just volume. A sale with no value is sent with no value — never as zero.",
              )}
            </p>
          </div>
        </fieldset>

        <div className="flex items-start gap-3">
          <Switch
            id="google_send_hashed_phone"
            checked={enviarTelefone}
            onCheckedChange={setEnviarTelefone}
          />
          <div>
            <Label htmlFor="google_send_hashed_phone">
              {t("Send the contact's phone number encrypted")}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t(
                "The phone number is sent in SHA-256, never in plain text, and helps Google link the conversion to whoever clicked the ad. It's personal data: turn it on only if your privacy policy covers this use.",
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Switch id="google_enabled" checked={habilitada} onCheckedChange={setHabilitada} />
          <Label htmlFor="google_enabled">{t("Send conversions to Google Ads")}</Label>
        </div>

        <Button type="submit" disabled={!podeSalvar || isPending}>
          {isPending ? t("Saving...") : t("Save")}
        </Button>
      </form>
    </Card>
  );
}

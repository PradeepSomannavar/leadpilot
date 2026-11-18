"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { copyToClipboard } from "@/lib/clipboard";
import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";

interface AvisoManual {
  url: string;
  segredo: string;
  eventos: string[];
}

/** Um valor que o dono leva para o painel do provedor: à vista e com um botão de copiar. */
function CampoCopiavel({ rotulo, valor, botao }: { rotulo: string; valor: string; botao: string }) {
  const t = useT();
  async function copiar() {
    // O helper também funciona em http://IP (self-host sem HTTPS), onde a API de cópia do navegador não existe.
    if (await copyToClipboard(valor)) toast.success(t("Copied."));
    else toast.error(t("I couldn't copy it. Select the text and copy it by hand."));
  }
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">{rotulo}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="break-all rounded-md bg-muted px-2 py-1 text-xs">{valor}</code>
        <Button size="sm" variant="outline" onClick={() => void copiar()}>
          {botao}
        </Button>
      </div>
    </div>
  );
}

/**
 * A Conexão (spec §7a): o dono escolhe o provedor (uma frase diz para que serve
 * cada um), cola a chave, o servidor a testa, registra o aviso de pagamento e
 * guarda cifrado. A tela só vê os 4 últimos. Trocar a chave de teste pela de
 * produção é a PUBLICAÇÃO: pede confirmação dizendo quantas empresas voltam ao
 * teste grátis. Quando o Asaas não registra o aviso pela API, o passo manual
 * (URL, token e eventos) aparece UMA vez: o token não volta a ser mostrado, e
 * quem o perder conecta de novo.
 */
export function ConexaoDaCobranca({
  provedor,
  modo,
  last4,
  urlDoWebhook,
}: {
  provedor: string | null;
  modo: string | null;
  last4: string | null;
  urlDoWebhook: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [escolhido, setEscolhido] = useState<ProvedorDeCobranca>(provedor === "asaas" ? "asaas" : "stripe");
  const [chave, setChave] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aPublicar, setAPublicar] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [manual, setManual] = useState<AvisoManual | null>(null);
  const asaas = escolhido === "asaas";
  // ponytail: o último segmento é o provedor (`urlDoWebhookDaCobranca`); trocá-lo aqui evita levar o env do servidor à tela.
  const urlDoEscolhido = urlDoWebhook === null ? null : urlDoWebhook.replace(/\/[a-z]+$/, `/${escolhido}`);

  async function conectar(confirmar: boolean) {
    setOcupado(true);
    setErro(null);
    try {
      const { data: r } = await apiClient.post<{ data: { modo: string; webhook: "automatico" | { manual: AvisoManual }; publicadas: number } }>(
        "/api/v1/admin/cobranca/conexao",
        { provedor: escolhido, chave: chave.trim(), ...(confirmar ? { confirmar_publicacao: true } : {}) },
      );
      setChave("");
      setAPublicar(null);
      setManual(r.webhook === "automatico" ? null : r.webhook.manual);
      if (r.webhook === "automatico") {
        toast.success(
          t(r.modo === "producao" ? "Connected in production: the next charges are real." : "Connected in test mode: no payment is real."),
        );
      } else {
        // "Conectado" sozinho faria o dono sair da tela com o aviso por cadastrar.
        toast.warning(t("Connected. One step left: register the notification in Asaas (see below)."));
      }
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === "publicacao_requer_confirmacao") {
        setAPublicar(Number(e.details?.assinaturas_de_teste ?? 0));
      } else if (e instanceof ApiError) {
        setErro(e.message);
      } else {
        showApiError(e);
      }
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card className="max-w-2xl space-y-4 p-6">
      {urlDoEscolhido === null && (
        // Antes do clique, não depois de um 422: o endereço vem da instalação, fora desta tela.
        <p role="alert" className="rounded-md border p-3 text-sm">
          {asaas
            ? t("Asaas only sends payment notifications to a public https address (e.g.: https://crm.example.com). Set up the system's domain with HTTPS and come back here.")
            : t("Stripe only sends payment notifications to a public https address (e.g.: https://crm.example.com). Set up the system's domain with HTTPS and come back here.")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{t("Payment provider")}</h2>
        {modo && <Badge variant={modo === "producao" ? "success" : "warning"}>{t(modo === "producao" ? "PRODUCTION" : "TEST MODE")}</Badge>}
      </div>
      {last4 && (
        <p className="text-sm">
          {t("Connected key:")} …{last4}
        </p>
      )}
      <div className="space-y-1">
        <Label htmlFor="provedor">{t("Provider")}</Label>
        <select
          id="provedor"
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={escolhido}
          onChange={(e) => setEscolhido(e.target.value === "asaas" ? "asaas" : "stripe")}
        >
          <option value="stripe">Stripe</option>
          <option value="asaas">Asaas</option>
        </select>
        <ul className="space-y-1 pt-1 text-sm text-muted-foreground">
          <li>
            <span className="font-medium text-foreground">Asaas</span>
            {" — "}
            {t("every month the customer receives the charge and pays by Pix, bank slip or card: the way Brazilians pay. It asks for the tax ID (CPF or CNPJ). Recommended if your customers are in Brazil.")}
          </li>
          <li>
            <span className="font-medium text-foreground">Stripe</span>
            {" — "}
            {t("charges the card automatically every month and accepts bank slips, but doesn't have Pix.")}
          </li>
        </ul>
      </div>
      <div className="space-y-1">
        <Label htmlFor="chave-secreta">{asaas ? t("Asaas API key") : t("Secret key")}</Label>
        <Input
          id="chave-secreta"
          type="password"
          autoComplete="off"
          value={chave}
          onChange={(e) => setChave(e.target.value)}
          placeholder={asaas ? "$aact_hmlg_…" : "sk_test_… / rk_test_…"}
        />
        <p className="text-xs text-muted-foreground">
          {asaas
            ? t("In Asaas: menu Integrations › API keys. Start with the Asaas sandbox account; switch to the production key when the test purchase works.")
            : t("In Stripe: Developers › API keys. Start with the test key; switch to the production one when the test purchase works.")}
        </p>
      </div>
      {erro && (
        <p role="alert" className="text-sm text-error-fg">
          {erro}
        </p>
      )}
      {aPublicar !== null && (
        <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
          <p>
            {(aPublicar === 1 ? t("{n} company subscribed in test mode. When you go live, it goes back to the free trial and needs to subscribe again with a real card.") : t("{n} companies subscribed in test mode. When you go live, they go back to the free trial and need to subscribe again with a real card.")).replace(
              "{n}",
              String(aPublicar),
            )}
          </p>
          <Button disabled={ocupado} onClick={() => void conectar(true)}>
            {t("Go live anyway")}
          </Button>
        </div>
      )}
      <Button disabled={ocupado || chave.trim().length < 10 || urlDoEscolhido === null} onClick={() => void conectar(false)}>
        {t("Test and connect")}
      </Button>
      {urlDoEscolhido && (
        <p className="text-xs text-muted-foreground">
          {t("Payment notifications arrive at")} <code>{urlDoEscolhido}</code>
        </p>
      )}
      {manual && (
        <section
          aria-label={t("One step left: register the payment notification in Asaas")}
          className="space-y-3 rounded-md border bg-warning-bg p-4 text-sm text-warning-fg"
        >
          <h3 className="font-semibold">{t("One step left: register the payment notification in Asaas")}</h3>
          <p>
            {t("Asaas didn't let the system register the notification on its own. In Asaas, open Integrations › Webhooks. If there's already a notification with the address below, edit it and change only the token; if not, click Add and fill it in like this:")}
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t("Name: System billing")}</li>
            <li>{t("Email: yours (Asaas tells you through it if notifications stop)")}</li>
            <li>{t("API version: v3")}</li>
            <li>{t("Webhook enabled: Yes")}</li>
            <li>{t("Sync queue enabled: Yes")}</li>
            <li>{t("Delivery type: Sequential")}</li>
          </ul>
          <CampoCopiavel rotulo={t("Notification URL")} valor={manual.url} botao={t("Copy URL")} />
          <CampoCopiavel rotulo={t("Authentication token")} valor={manual.segredo} botao={t("Copy token")} />
          <div className="space-y-1">
            <p className="text-xs font-medium">{t("Events: check these, one by one")}</p>
            <ul className="space-y-0.5 font-mono text-xs">
              {manual.eventos.map((evento) => (
                <li key={evento} data-evento>
                  {evento}
                </li>
              ))}
            </ul>
          </div>
          <p>{t("The token appears only now: if you leave this screen without copying it, connect again to generate another one.")}</p>
          <p>{t("When the first notification arrives, the step gets checked in the Overview.")}</p>
          <Button variant="outline" onClick={() => setManual(null)}>
            {t("Done, I've registered it")}
          </Button>
        </section>
      )}
    </Card>
  );
}

"use client";

/**
 * O formulário do ENDEREÇO DE CAPTURA — a fatia que faz o ref valer para quem
 * não escreve código.
 *
 * O que esta tela entrega é uma URL: a pessoa cola no botão de WhatsApp da
 * landing page, no lugar do `wa.me`, e o CRM passa a guardar as UTMs do clique
 * e a mandar o ref curto dentro do texto da mensagem
 * (`app/api/v1/anuncios/meta/[org]/route.ts`).
 *
 * Irmão dos dois formulários acima, e com o mesmo gate (admin + MFA na action).
 */

import { useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateCapturaDeUtm } from "@/app/actions/settings/updateCapturaDeUtm";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { copyToClipboard } from "@/lib/clipboard";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { EstadoDaCaptura } from "@/lib/plataformas-de-anuncio/landing-config";

const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Check the fields: some value is not in the expected format.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization administrator can change this address.",
  mfa_required: "Confirm your second factor to save this change.",
  erro_ao_gravar: "Couldn't save right now. Try again in a moment.",
};

const TEXTO_PADRAO = "Hi! I came from the website. [ref:{token}]";

/**
 * As macros de URL da plataforma, no exemplo que a tela manda copiar.
 *
 * Elas NÃO são traduzidas nem geradas: são o vocabulário da plataforma de
 * anúncio, e escrevê-las em espanhol faria a URL parar de funcionar em
 * silêncio.
 */
const EXEMPLO_DE_PARAMETROS =
  "utm_source=meta&utm_campaign={{campaign.name}}&utm_adset={{adset.name}}&utm_ad={{ad.name}}&utm_placement={{placement}}";

/**
 * A origem da página vence a variável de build: a `NEXT_PUBLIC_APP_URL` é
 * embutida no build e, num self-host em Docker, fica congelada no marcador do
 * Dockerfile — a URL colada na landing page apontaria para o lugar errado.
 * Mesma lição de `app/app/webhooks/_components/SourceDetail.tsx`.
 */
const assinarOrigem = () => () => {};
const origemDoNavegador = () => window.location.origin;
const origemNoServidor = () => "";

function enderecoDeCaptura(slug: string, plataforma: "meta" | "google", origem: string): string {
  return `${origem}/api/v1/anuncios/${plataforma}/${encodeURIComponent(slug)}`;
}

export function FormularioDeCapturaDeUtm({
  estado,
  idioma,
  slug,
  numerosConectados,
  plataforma = "meta",
}: {
  plataforma?: "meta" | "google";
  estado: EstadoDaCaptura | null;
  idioma: Idioma;
  /** O apelido da organização na URL — é o `[org]` da rota pública. */
  slug: string;
  /** Os números que o CRM já conhece, para não obrigar a digitar. */
  numerosConectados: string[];
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const telefoneExemplo = useTelefoneExemplo();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [numero, setNumero] = useState(estado?.whatsappE164 ?? numerosConectados[0] ?? "");
  const [texto, setTexto] = useState(estado?.messageTemplate ?? TEXTO_PADRAO);
  const [habilitada, setHabilitada] = useState(estado?.habilitada ?? true);

  const origem = useSyncExternalStore(assinarOrigem, origemDoNavegador, origemNoServidor);
  const urlParaColar = `${enderecoDeCaptura(slug, plataforma, origem)}${plataforma === "meta" ? `?${EXEMPLO_DE_PARAMETROS}` : ""}`;
  const podeSalvar = numero.trim().length >= 8 && texto.includes("{token}");

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    startTransition(async () => {
      const resultado = await updateCapturaDeUtm({
        plataforma: plataforma === "google" ? "google_ads" : "meta_ads",
        whatsapp_e164: numero,
        message_template: texto,
        enabled: habilitada,
      });

      if (resultado.ok) {
        toast.success(t("Capture address saved."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "I couldn't save right now."));
    });
  }

  async function copiar() {
    const copiou = await copyToClipboard(urlParaColar);
    if (copiou) toast.success(t("Address copied."));
    else toast.error(t("Couldn't copy — select and copy manually."));
  }

  return (
    <Card className="p-6" data-testid={`captura-${plataforma}`}>
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <p className="font-medium">
            {t(
              plataforma === "google"
                ? "Google Ads source capture"
                : "Capture address (no script on the page)",
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            {t(
              "Instead of the WhatsApp link, your page's button points to this address. It stores the source, creates a short code, and opens WhatsApp with that code in the text — the visitor sees nothing beyond the usual button.",
            )}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor={`${plataforma}_captura_numero`}>{t("Which WhatsApp to send to")}</Label>
          <Input
            id={`${plataforma}_captura_numero`}
            list={`${plataforma}_captura_numeros_conectados`}
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            placeholder={telefoneExemplo}
          />
          {/* Os números conectados entram como SUGESTÃO, não como lista fechada:
              o número da landing page não precisa ser um canal do CRM. */}
          <datalist id={`${plataforma}_captura_numeros_conectados`}>
            {numerosConectados.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <p className="text-xs text-muted-foreground">
            {t(
              "International format, with the country code. Numbers already connected appear as a suggestion.",
            )}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor={`${plataforma}_captura_texto`}>
            {t("Text the person will send")}
          </Label>
          <Input
            id={`${plataforma}_captura_texto`}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder={TEXTO_PADRAO}
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "Must contain the code field — that's where the short code goes before opening WhatsApp.",
            )}
          </p>
        </div>

        <div className="flex items-center justify-between rounded-md border p-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${plataforma}_captura_habilitada`}>
              {t("Capture address on")}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t(
                "Turning it off makes the address stop responding. Anyone already using the direct WhatsApp link isn't affected.",
              )}
            </p>
          </div>
          <Switch
            id={`${plataforma}_captura_habilitada`}
            checked={habilitada}
            onCheckedChange={setHabilitada}
          />
        </div>

        <div className="rounded-md border p-4">
          <p className="text-sm font-medium">{t("Paste this address into your page's button")}</p>
          {plataforma === "google" && (
            <p className="mt-2 text-sm">
              {t(
                "The site button needs to pass along gclid, gbraid, or wbraid received on the page. A fixed address without these parameters doesn't identify the click. Keep the code in the message sent to WhatsApp.",
              )}
            </p>
          )}
          <code className="mt-2 block overflow-x-auto rounded-md bg-muted/50 p-2 text-xs break-all">
            {urlParaColar}
          </code>
          <p className="mt-2 text-xs text-muted-foreground">
            {t(
              "The fields in braces are filled in by the ad platform itself when you put them in the ad's URL parameters. If your page serves more than one campaign, the button needs to pass along the parameters the page received — without that, the conversation comes in with no source.",
            )}
          </p>
          <Button type="button" variant="outline" className="mt-3" onClick={copiar}>
            {t("Copy address")}
          </Button>
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isPending || !podeSalvar}>
            {isPending ? t("Saving…") : t("Save capture address")}
          </Button>
          {!podeSalvar && (
            <span className="text-xs text-muted-foreground">
              {t("Enter the number and keep the code field in the text so you can save.")}
            </span>
          )}
        </div>
      </form>
    </Card>
  );
}

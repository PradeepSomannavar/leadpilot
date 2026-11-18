"use client";

import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateGoogleOAuth } from "@/app/actions/settings/updateGoogleOAuth";
import { clientSecretTemFormato } from "@/lib/agenda/google/oauth";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Props {
  readonly clientIdSalvo: string | null;
  /**
   * SE existe segredo gravado — nunca QUAL. Devolver o valor para preencher o
   * campo o vazaria a cada render, para qualquer XSS, para o payload do RSC e
   * para o cache do navegador. Mesma disciplina de `hasToken` em
   * `app/api/v1/channels/official/route.ts`.
   */
  readonly temSegredoSalvo: boolean;
  readonly atualizadoEm: string | null;
  /** O par está no `.env` desta instalação (o piso de rollback). */
  readonly temNoAmbiente: boolean;
  readonly enderecoDeRetorno: string;
}

export function FormularioDoGoogle({
  clientIdSalvo,
  temSegredoSalvo,
  atualizadoEm,
  temNoAmbiente,
  enderecoDeRetorno,
}: Props) {
  const t = useT();
  const router = useRouter();
  const [clientId, setClientId] = useState(clientIdSalvo ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [salvando, iniciar] = useTransition();

  // O secret digitado tem caractere que não existe numa chave do Google (aspa,
  // vírgula, espaço — a marca da colagem errada do JSON de credenciais). Só vale
  // quando há algo digitado: vazio significa "mantenha o que está gravado". A
  // cerca é a MESMA do servidor (`clientSecretTemFormato`), para não divergir.
  const secretComFormatoRuim = clientSecret.trim().length > 0 && !clientSecretTemFormato(clientSecret);

  const podeSalvar =
    clientId.trim().length >= 10 &&
    !secretComFormatoRuim &&
    // Sem segredo gravado, ele é OBRIGATÓRIO — salvar só o client id deixaria a
    // instalação com meia credencial, que é indistinguível de nenhuma para o
    // resolvedor e não diz isso a ninguém.
    (temSegredoSalvo || clientSecret.trim().length >= 10);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Google Calendar for this installation")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("With these two pieces of information, whoever handles support can connect their personal Google calendar and see the CRM's appointments there. They apply to the whole installation — each person connects their own account afterward, on their own.")}
        </p>
      </header>

      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="redirect">{t("Redirect URL")}</Label>
          {/*
            O valor que precisa estar registrado no console do Google, pronto
            para copiar. Ele é comparado BYTE A BYTE pelo Google, então digitar à
            mão é a origem clássica do `redirect_uri_mismatch` — um erro que
            aponta para o Google e não para a divergência.
          */}
          <Input id="redirect" readOnly value={enderecoDeRetorno} data-testid="google-redirect" />
          <p className="text-xs text-muted-foreground">
            Cole exatamente isto em &ldquo;URIs de redirecionamento autorizados&rdquo;, na tela
            de credenciais do Google Cloud.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="client-id">ID do cliente</Label>
          <Input
            id="client-id"
            data-testid="google-client-id"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="000000000000-xxxxxxxx.apps.googleusercontent.com"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="client-secret">{t("Client secret key")}</Label>
          <Input
            id="client-secret"
            data-testid="google-client-secret"
            type="password"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            placeholder={temSegredoSalvo ? "••••••••  (already registered)" : "GOCSPX-…"}
          />
          {secretComFormatoRuim ? (
            <p data-testid="google-secret-formato-ruim" className="text-xs text-warning">
              {t("This key has quotes, commas or spaces — a sign it was pasted together with the rest of the file. Copy only the value that starts with GOCSPX-, with nothing pasted after it.")}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {temSegredoSalvo
                ? t("A key is already registered. Leave it blank to keep it, or enter a new one to replace it.")
                : t("It's stored encrypted and never appears on this screen again.")}
            </p>
          )}
        </div>

        {/*
          ONDE ESTÁ O QUE VALE. Sem isto, quem tem o par no `.env` abre a tela
          vazia e conclui que não há nada configurado — e a precedência (banco
          primeiro, `.env` como piso) fica invisível justamente para quem precisa
          entendê-la ao salvar.
        */}
        {temNoAmbiente ? (
          <p
            data-testid="google-tem-no-ambiente"
            className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
          >
            {t("This installation already has credentials in the server's configuration file. What you save here takes their place; deleting what's here makes the system go back to using the ones from the file.")}
          </p>
        ) : null}

        <p className="rounded-md border border-warning/40 bg-warning-bg p-3 text-xs leading-4 text-text-muted">
          {/*
            O efeito colateral que ninguém antecipa: trocar o client id ou a
            chave invalida os refresh tokens que o Google já emitiu para esta
            instalação. Toda conexão existente cai em `token_expired` no próximo
            passe do cron e exige reconexão manual. É comportamento do Google, e
            silencioso se a tela não avisar.
          */}
          <strong className="font-semibold text-text">{t("When changing a credential already in use:")}</strong>{" "}
          {t("anyone who already connected their calendar will need to connect it again. Google invalidates old authorizations when the app changes — there's no way to avoid it, and nobody loses an appointment because of it.")}
        </p>

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {atualizadoEm ? `Última alteração em ${atualizadoEm}.` : t("Never configured here.")}
          </span>
          <Button
            data-testid="google-salvar"
            disabled={!podeSalvar || salvando}
            onClick={() =>
              iniciar(async () => {
                const r = await updateGoogleOAuth({
                  client_id: clientId.trim(),
                  // Campo vazio = "mantenha o que está gravado". Mandar string
                  // vazia faria o Zod recusar e a tela culpar quem só queria
                  // corrigir o id.
                  ...(clientSecret.trim() ? { client_secret: clientSecret.trim() } : {}),
                });
                if (!r.ok) {
                  toast.error(t(ehRecusaDeEscrita(r.error) ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error] : r.error));
                  return;
                }
                toast.success(t("Google credentials saved."));
                setClientSecret("");
                router.refresh();
              })
            }
          >
            {salvando ? "Saving…" : "Save"}
          </Button>
        </div>
      </Card>
    </div>
  );
}

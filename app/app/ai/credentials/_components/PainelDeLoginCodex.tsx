"use client";

import { useState, useTransition } from "react";

import {
  conectarLoginCodex,
  desconectarLoginCodexAgora,
} from "@/app/actions/settings/conectarLoginCodex";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { irAoDesafioDeMfa } from "@/lib/auth/ir-ao-desafio-de-mfa";
import {
  MENSAGEM_DA_RECUSA_DE_ESCRITA,
  ehRecusaDeEscrita,
} from "@/lib/auth/recusa-de-escrita-de-admin";

/**
 * O PAINEL SIWC — o link, o campo de colagem, o aviso e o estado
 * da conta DESTE empresa.
 *
 * ─── Por que ele mora em Credenciais e não mais em /admin/sistema ──────────
 *
 * A decisão do mantenedor (PR #1672) foi "uma conta ChatGPT por empresa": o
 * interruptor continua sendo o da instalação, em `/admin/sistema`, mas quem
 * CONECTA é o admin da empresa, no mesmo lugar onde ela já guarda as outras
 * credenciais de IA. Quem revende escolhe se conecta a conta dele em cada
 * empresa ou deixa o cliente conectar a dele — e o caminho do revendedor é o
 * modo suporte `full`, que já resolve como admin da empresa.
 *
 * ─── O aviso é longo de propósito ──────────────────────────────────────────
 *
 * As três frases são as que alguém só descobre depois de quebrar: o
 * SIWC usa o fluxo público documentado pela OpenAI para apps auto-hospedados;
 * o recurso nasce DESLIGADO (o interruptor é da instalação), e eventual
 * reserva continua sendo a chave de API da própria organização.
 */
export function PainelDeLoginCodex({
  url,
  codeVerifier,
  conectado,
  validada,
  siwcAutorizado,
}: {
  url: string;
  codeVerifier: string;
  /** Há linha de login nesta empresa? Vem do servidor, já filtrado por módulo. */
  conectado: boolean;
  /** `validated_at` preenchido — a troca (ou a renovação) provou o login. */
  validada: boolean;
  /** A credencial salva autoriza os scopes SIWC para usar a assinatura. */
  siwcAutorizado: boolean;
}) {
  const t = useT();
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [conectouAgora, setConectouAgora] = useState(false);
  const [pendente, startTransition] = useTransition();

  /** As falhas que as actions devolvem — na voz de quem opera a VPS. */
  const NOSSAS_MENSAGENS: Record<string, string> = {
    invalid_input:
      "The pasted code doesn't look like a code. Paste the whole address the browser showed.",
    troca_recusada:
      "OpenAI rejected the code. It's single-use: generate the link again and paste the new code.",
    plano_nao_autorizado:
      "Esta conta não concedeu os escopos necessários para usar modelos pela assinatura. Gere um link novo, autorize o acesso e conecte novamente.",
    identidade_invalida:
      "Não foi possível validar a identidade devolvida pela OpenAI. Gere um link novo e tente conectar outra vez.",
    conta_diferente:
      "Esta empresa já está vinculada a outra conta ChatGPT. Desconecte a conta atual antes de vincular uma conta diferente.",
    registro_incompleto:
      "A OpenAI não concluiu o cadastro desta instalação. Recarregue a tela e tente de novo.",
    host_siwc:
      "Não foi possível registrar o identificador desta instalação. Tente de novo e, se persistir, peça ao administrador da instalação para verificar o banco.",
    cifragem:
      "This server doesn't have the encryption key (AI_CRED_AES_KEY) configured, so the login can't be stored.",
    banco: "The database rejected the save. Try again in a moment.",
    modulo_desligado:
      "The feature is off in this installation. Only whoever manages the installation can turn it on, in Optional features.",
    forbidden_role: "Only this company's administrator can connect the account.",
    forbidden_tenant: "You don't have an active company to save this account to.",
    unauthenticated: "Session expired. Sign in again.",
    somente_leitura: "Read-only or closed follow-up.",
    retorno_sem_estado:
      "Cole o endereço inteiro da barra do navegador (começa com http://127.0.0.1:1455/auth/callback), não só o código.",
    estado_invalido:
      "This address didn't come from this screen's link, opened by you in this company — or the link expired (it's valid for 10 minutes and only once). Reload the page, open the link again and paste the new address.",
  };

  function conectar() {
    setErro(null);
    const limpo = codigo.trim();
    startTransition(async () => {
      const r = await conectarLoginCodex({ codigo: limpo, codeVerifier });
      if (r.ok) {
        setConectouAgora(true);
        setCodigo("");
        return;
      }
      if (r.error === "mfa_required") return irAoDesafioDeMfa();
      setErro(
        t(
          ehRecusaDeEscrita(r.error)
            ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error]
            : (NOSSAS_MENSAGENS[r.error] ?? "We couldn't connect. Try again in a moment."),
        ),
      );
    });
  }

  function desconectar() {
    setErro(null);
    startTransition(async () => {
      const r = await desconectarLoginCodexAgora();
      if (r.ok) {
        setConectouAgora(false);
        return;
      }
      if (r.error === "mfa_required") return irAoDesafioDeMfa();
      setErro(t(NOSSAS_MENSAGENS[r.error] ?? "We couldn't disconnect. Try again in a moment."));
    });
  }

  const jaConectado = (conectado && !conectouAgora) || conectouAgora;

  return (
    <Card data-testid="painel-login-codex">
      <CardHeader>
        <CardTitle>{t("Connect the ChatGPT subscription")}</CardTitle>
        <CardDescription>
          {t(
            "Each company connects its own ChatGPT account. Open the link and sign in with the account that has the subscription. At the end, the browser goes to http://127.0.0.1:1455/auth/callback, which may not open — that's expected. Copy that whole address from the browser bar and paste it here.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor="codex-link" className="text-base">
            {t("Access link")}
          </Label>
          <Input id="codex-link" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        </div>

        <div className="flex items-end gap-3">
          <div className="flex-1 space-y-1">
            <Label htmlFor="codex-codigo" className="text-base">
              {t("Address where the browser stopped")}
            </Label>
            <Input
              id="codex-codigo"
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              disabled={pendente}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <Button onClick={conectar} disabled={pendente || codigo.trim() === ""}>
            {t("Connect")}
          </Button>
        </div>

        <div
          className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-4 text-sm"
          data-testid="aviso-login-codex"
        >
          <p className="font-medium">{t("Before turning on")}</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              {t(
                "Authorization uses Sign in with ChatGPT for self-hosted apps. Access depends on the subscription's terms and usage limits and may change according to OpenAI's rules.",
              )}
            </li>
            <li>
              {t(
                "This feature is off by default; only whoever manages the installation can turn it on, in Optional features. When on, each company connects its own account here.",
              )}
            </li>
            <li>
              {t(
                "The subscription is personal and has limits per usage window. Don't share this account across organizations or try to get around the limits.",
              )}
            </li>
            <li>
              {t(
                "For high-volume customer support, prefer the organization's own API key. If configured, it can serve as a fallback when the subscription hits limits or fails.",
              )}
            </li>
          </ul>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-lg border p-4 text-sm">
          <p data-testid="estado-login-codex">
            {jaConectado && !siwcAutorizado && !conectouAgora
              ? t("There's a previous saved login, but it hasn't authorized use of the ChatGPT plan yet. Connect again through this link to list models and use the subscription.")
              : jaConectado
              ? t(
                  "Account connected in this company, stored encrypted. The system renews the token before it expires — within the 8-day window, and also when the system wakes up.",
                )
              : t("No account connected in this company yet.")}
            {jaConectado && !validada && !conectouAgora
              ? ` ${t("No validation recorded yet: generate the link again and reconnect.")}`
              : ""}
          </p>
          {jaConectado && (
            <Button variant="outline" onClick={desconectar} disabled={pendente}>
              {t("Disconnect")}
            </Button>
          )}
        </div>

        {conectouAgora && (
          <p className="text-sm text-muted-foreground" role="status">
            {t(
              "Login stored encrypted in this company. The agent can use the subscription within its limits; if there's an eligible failure and a fallback is configured, it uses this organization's API key.",
            )}
          </p>
        )}
        {erro && (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

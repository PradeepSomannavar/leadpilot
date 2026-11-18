"use client";

/**
 * O formulário da conexão com a conta de anúncios.
 *
 * ── Por que o campo do token nasce VAZIO e isso não é um bug ─────────────────
 *
 * A tela nunca recebe o token — `lerEstadoDaConexao` devolve só um booleano.
 * Então o input vazio significa "mantenha o que está gravado", e o placeholder
 * diz isso com todas as letras. Pré-preencher com o valor real o colocaria no
 * HTML de uma página que o browser cacheia, e o segredo passaria a viver em
 * disco de cliente. Mesmo contrato da tela do Google (`/admin/google`).
 *
 * ── O switch pausa; NÃO existe remover ──────────────────────────────────────
 *
 * Desligar interrompe o envio e mantém a credencial gravada — é o que o texto
 * ao lado do switch diz, e é tudo o que esta tela faz. Pausar sem apagar é
 * deliberado: quem só queria parar por uma semana não deveria ter de conseguir
 * um token novo na plataforma, porque o caminho de volta é o passo caro.
 *
 * ⚠️ LACUNA CONHECIDA: remover a conexão não tem superfície. Não há botão de
 * desconectar, e a única saída hoje é DELETE na tabela — o que contraria o
 * invariante 6 da doutrina de restrição de canal, que cobra tela para ver e
 * tela para MUDAR todo estado configurável. Fica registrado aqui em vez de
 * virar comentário que descreve um botão inexistente: até existir, este texto
 * é a única coisa que impede alguém de procurar o botão na tela.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateAdPlatformConnection } from "@/app/actions/settings/updateAdPlatformConnection";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { EstadoDaConexao } from "@/lib/conversoes/estado-da-conexao";

/**
 * Cada recusa vira uma frase que diz O QUE FAZER. `cifra_indisponivel` é a que
 * mais importa acertar: é problema de INSTALAÇÃO, e um texto genérico mandaria o
 * admin do tenant refazer um cadastro que já está certo, para falhar igual.
 */
const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Check the fields: some value is not in the expected format.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization admin can change this connection.",
  mfa_required: "Confirm your second factor to save this change.",
  cifra_indisponivel:
    "This installation is missing the encryption master key, so the token wasn't saved. Whoever installed the system needs to configure it — redoing this setup here won't fix it.",
  erro_ao_gravar: "Couldn't save right now. Try again in a moment.",
};

export function FormularioDeConversoes({
  estado,
  idioma,
}: {
  estado: EstadoDaConexao;
  idioma: Idioma;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [datasetId, setDatasetId] = useState(estado.datasetId ?? "");
  const [token, setToken] = useState("");
  const [codigoDeTeste, setCodigoDeTeste] = useState(estado.testEventCode ?? "");
  const [habilitada, setHabilitada] = useState(estado.habilitada);

  // Ligar sem nunca ter gravado token deixaria a conexão "ativa" e o livro-razão
  // acumulando `credencial_incompleta` — barrar aqui explica antes de acontecer.
  const podeSalvar = datasetId.trim().length >= 5 && (estado.temToken || token.trim().length >= 20);

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    startTransition(async () => {
      const resultado = await updateAdPlatformConnection({
        platform: "meta_ads",
        dataset_id: datasetId.trim(),
        access_token: token.trim() || undefined,
        test_event_code: codigoDeTeste.trim() || null,
        enabled: habilitada,
      });

      if (resultado.ok) {
        setToken("");
        toast.success(t("Connection saved."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "I couldn't save right now."));
    });
  }

  return (
    <Card className="p-6">
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="dataset_id">{t("Conversion destination identifier")}</Label>
          <Input
            id="dataset_id"
            inputMode="numeric"
            value={datasetId}
            onChange={(e) => setDatasetId(e.target.value)}
            placeholder="123456789012345"
          />
          <p className="text-xs text-muted-foreground">
            {t("Numbers only. You'll find it in the ads manager, in the data source that receives the conversions.")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="access_token">{t("Access token")}</Label>
          <Input
            id="access_token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={
              estado.temToken
                ? t("Saved. Leave blank to keep it.")
                : t("Paste the token generated on the platform")
            }
          />
          <p className="text-xs text-muted-foreground">
            {t("Stored encrypted. It never shows on this screen again after it's saved.")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="test_event_code">{t("Test code (optional)")}</Label>
          <Input
            id="test_event_code"
            value={codigoDeTeste}
            onChange={(e) => setCodigoDeTeste(e.target.value)}
            placeholder="TEST12345"
          />
          <p className="text-xs text-muted-foreground">
            {t("While this is filled in, sales are sent marked as test and don't count toward optimization. Delete it when you're done checking.")}
          </p>
        </div>

        <div className="flex items-center justify-between rounded-md border p-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="enabled">{t("Report sales automatically")}</Label>
            <p className="text-xs text-muted-foreground">
              {t("Turning it off pauses sending and keeps the credential saved.")}
            </p>
          </div>
          <Switch id="enabled" checked={habilitada} onCheckedChange={setHabilitada} />
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isPending || !podeSalvar}>
            {isPending ? t("Saving…") : t("Save connection")}
          </Button>
          {!podeSalvar && (
            <span className="text-xs text-muted-foreground">
              {t("Fill in the identifier and the token to be able to save.")}
            </span>
          )}
        </div>
      </form>
    </Card>
  );
}

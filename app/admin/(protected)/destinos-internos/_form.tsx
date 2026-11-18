"use client";

import { useState, useTransition } from "react";

import { updateDestinosInternos } from "@/app/actions/settings/updateDestinosInternos";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";

interface Props {
  readonly listaInicial: readonly string[];
  /** A lista que está na tela veio do `.env`, porque ninguém nunca salvou aqui. */
  readonly vemDoPiso: boolean;
}

/**
 * Uma entrada por linha, com botão de salvar — e NÃO um interruptor que salva
 * ao digitar, como `/admin/cadastro`. A diferença é o que se perde ao errar:
 * lá é um estado de dois valores, reversível com um clique; aqui é uma lista
 * que o operador monta, e salvar a cada tecla gravaria `10.` e `10.1.` no
 * caminho de digitar `10.1.0.0/16`.
 */
export function FormularioDeDestinosInternos({ listaInicial, vemDoPiso }: Props) {
  const t = useT();
  const [texto, setTexto] = useState(listaInicial.join("\n"));
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState(false);
  const [pendente, iniciar] = useTransition();

  function salvar() {
    setErro(null);
    setSalvo(false);
    iniciar(async () => {
      const r = await updateDestinosInternos({ destinos: texto });
      if (r.ok) {
        setSalvo(true);
        return;
      }
      // A entrada recusada volta NOMEADA. "Valor inválido" mandaria o operador
      // conferir dez linhas para achar a que tem um espaço no meio.
      if ("invalidas" in r && r.invalidas && r.invalidas.length > 0) {
        setErro(`${t("I didn't understand these lines:")} ${r.invalidas.join(", ")}`);
        return;
      }
      setErro(t(ehRecusaDeEscrita(r.error) ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error] : "Couldn't save. Try again in a moment."));
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Allowed addresses")}</CardTitle>
        <CardDescription>
          {t(
            "By default, this installation doesn't talk to its own network: an address like 10.0.0.5 or 192.168.1.20 is refused before any file or key leaves here. What's on this list stops being refused — and only that: the address still needs to be https in production, and it still only applies to what the INSTALLATION configures. The address a company chooses in its own panel still can't point inward, whether it's here or not.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="destinos">{t("One address per line")}</Label>
          <Textarea
            id="destinos"
            data-testid="destinos-internos"
            rows={6}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder={"10.1.2.7\n10.1.0.0/16"}
            spellCheck={false}
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "Accepts an IP (10.1.2.7) or a range (10.1.0.0/16). Hostnames aren't accepted: what's checked is the address the name points to at the time, not the name.",
            )}
          </p>
        </div>

        {/*
          ONDE ESTÁ O QUE VALE. Sem isto, quem tem a lista no `.env` abre a tela,
          vê o conteúdo dele e salva achando que confirmou — e o que fez foi
          congelar aquele valor no banco e desligar o arquivo para sempre.
          Mesma advertência, e mesma razão, de `/admin/google`.
        */}
        {vemDoPiso && listaInicial.length > 0 ? (
          <p
            data-testid="destinos-vem-do-env"
            className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
          >
            {t(
              "This list still comes from the server's configuration file, because it has never been saved here. Once you save, what's on this screen takes effect, and the file stops being read.",
            )}
          </p>
        ) : null}

        <div className="flex items-center gap-3">
          <Button onClick={salvar} disabled={pendente} data-testid="salvar-destinos">
            {pendente ? t("Saving…") : t("Save")}
          </Button>
          {salvo && !erro ? (
            <span className="text-sm text-muted-foreground" role="status">
              {t("List saved.")}
            </span>
          ) : null}
        </div>

        {erro ? (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        ) : null}

        <p className="rounded-md border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/20">
          {t(
            "Each address here is a door this server can open into its own network, carrying the installation's key along with it. Declare the address of the service you put there yourself — never a whole range for convenience.",
          )}
        </p>
      </CardContent>
    </Card>
  );
}

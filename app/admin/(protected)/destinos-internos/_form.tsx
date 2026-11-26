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
  /** The list on screen came from `.env` because nobody has saved here yet. */
  readonly vemDoPiso: boolean;
}

/**
 * One entry per line, with a save button — NOT a toggle that saves while typing,
 * as in `/admin/cadastro`.
 */
export function FormularioDeDestinosInternos({ listaInicial: initialList, vemDoPiso: comesFromEnv }: Props) {
  const t = useT();
  const [text, setText] = useState(initialList.join("\n"));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function save() {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const r = await updateDestinosInternos({ destinos: text });
      if (r.ok) {
        setSaved(true);
        return;
      }
      // Rejected entries are returned by NAME. "Invalid value" would make the operator
      // inspect ten lines to find the one containing an extra space.
      if ("invalidas" in r && r.invalidas && r.invalidas.length > 0) {
        setError(`${t("I didn't understand these lines:")} ${r.invalidas.join(", ")}`);
        return;
      }
      setError(t(ehRecusaDeEscrita(r.error) ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error] : "Couldn't save. Try again in a moment."));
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
            value={text}
            onChange={(e) => setText(e.target.value)}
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
          WHERE THE EFFECTIVE VALUE IS. Without this, whoever has the list in the `.env` opens the screen,
          sees its contents and saves thinking they confirmed — and what they did was
          freeze that value in the database and turn the file off for good.
          Same warning, and same reason, as `/admin/google`.
        */}
        {comesFromEnv && initialList.length > 0 ? (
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
          <Button onClick={save} disabled={pending} data-testid="salvar-destinos">
            {pending ? t("Saving…") : t("Save")}
          </Button>
          {saved && !error ? (
            <span className="text-sm text-muted-foreground" role="status">
              {t("List saved.")}
            </span>
          ) : null}
        </div>

        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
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

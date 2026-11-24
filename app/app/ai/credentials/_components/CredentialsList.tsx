"use client";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Plus } from "@/lib/ui/icons";
import {
  ehProvedorDeDecisao,
  ehProvedorSuportado,
  PROVEDORES_COM_CHAVE,
  type ProvedorComChave,
} from "@/lib/ai/pontos/provedores";
import { PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import {
  credentialStatus,
  useCredentialsList,
  type CredentialRow,
  type ServiceProvider,
} from "@/hooks/ai/useCredentials";
import { credencialEmUsoPeloJev } from "@/lib/ai/decisao/credencial";
import type { OrigemDoJev } from "@/lib/ai/decisao/origem";
import { avisoAoExcluirAChaveDoJev } from "@/lib/ai/decisao/textos";
import { useT } from "@/hooks/i18n/useT";
import { CredentialCard } from "./CredentialCard";
import { AddCredentialDialog } from "./AddCredentialDialog";

interface Props {
  initialData: CredentialRow[];
  canWrite: boolean;
  usageMap: Record<string, number>;
  /**
   * When Jev is enabled, its tasks and whether the primary AI can make
   * assessments without it (`page.tsx`). Resolve its key from the live list.
   */
  jev?: { tarefas: readonly string[]; temIaPrincipal: boolean; origem?: OrigemDoJev } | null;
  /**
   * Whether the installation has a provider or gateway AI key in `.env`.
   * This is the kit's usual setup, and that key is not a row in this list.
   */
  instalacaoTemIa?: boolean;
}

// Get labels and order from the lists so a new provider appears automatically
// without adding it in three places.
const PROVIDER_LABELS: Record<string, string> = Object.fromEntries([
  ...PROVEDORES_COM_CHAVE.map((p) => [p.id, p.rotulo]),
  ...PROVEDORES_DE_SERVICO.map((p) => [p.id, p.rotulo]),
]);

const PROVIDER_ORDER: (ProvedorComChave | ServiceProvider)[] = [
  ...PROVEDORES_COM_CHAVE.map((p) => p.id),
  ...PROVEDORES_DE_SERVICO.map((p) => p.id),
];

export function CredentialsList({
  initialData,
  canWrite,
  usageMap,
  jev = null,
  instalacaoTemIa: installationHasAi = false,
}: Props) {
  const t = useT();
  const { data } = useCredentialsList({ initialData });
  const [addOpen, setAddOpen] = useState(false);

  const credentials = data ?? [];

  // Build groups from the source list. A hand-written list could silently
  // omit the credentials of newly added providers.
  const grouped: Partial<Record<ProvedorComChave | ServiceProvider, CredentialRow[]>> = Object.fromEntries(
    PROVIDER_ORDER.map((p) => [p, [] as CredentialRow[]]),
  );
  for (const c of credentials) {
    grouped[c.provider]?.push(c);
  }

  // Pick Jev's key from the refreshed list using the same rule as for
  // network calls.
  const doJev = jev ? credencialEmUsoPeloJev(credentials, jev.origem) : null;
  const jevDeleteWarning =
    !doJev || !jev
      ? undefined
      : avisoAoExcluirAChaveDoJev({
          temOutraChave: credencialEmUsoPeloJev(credentials.filter((c) => c.id !== doJev.id), jev.origem) !== null,
          tarefas: jev.tarefas,
          temIaPrincipal: jev.temIaPrincipal,
        });

  // Jev's key alone cannot handle customer service: it makes decisions, not
  // conversation. Without this warning the screen would incorrectly look ready.
  const soDecisao =
    !installationHasAi &&
    credentials.some((c) => ehProvedorDeDecisao(c.provider)) &&
    // A rejected conversation key cannot serve anyone, but a key still being
    // tested counts so the warning does not flash just after a key is pasted.
    !credentials.some(
      (c) => c.is_active && ehProvedorSuportado(c.provider) && credentialStatus(c) !== "invalid",
    );

  if (credentials.length === 0) {
    return (
      <>
        <Card className="flex flex-col items-center gap-3 p-10 text-center">
          <h2 className="font-medium">{t("No key registered yet")}</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            {t(
              "Your agents can only think once you paste an Anthropic, OpenAI, or Google key here. Billing goes straight to your account with the provider, and the key is stored encrypted.",
            )}
          </p>
          {canWrite && (
            <Button className="mt-1" onClick={() => setAddOpen(true)}>
              <Plus size={14} aria-hidden className="mr-2" /> {t("Add credential")}
            </Button>
          )}
        </Card>
        <AddCredentialDialog open={addOpen} onOpenChange={setAddOpen} />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {soDecisao && (
        <Card className="border-amber-500/40 bg-amber-500/5 p-4" data-testid="aviso-so-decisao">
          <p className="text-sm">
            {t("Jev doesn't talk to the customer — your main AI's key is missing.")}
          </p>
        </Card>
      )}
      <div className="flex sm:justify-end">
        {canWrite && (
          <Button onClick={() => setAddOpen(true)} className="w-full sm:w-auto">
            <Plus size={14} aria-hidden className="mr-2" /> {t("Add credential")}
          </Button>
        )}
      </div>
      {PROVIDER_ORDER.map((p) => {
        // Use `?? []` because a provider may have no credentials yet,
        // and the grouping only contains providers with credentials.
        const rows = grouped[p] ?? [];
        if (rows.length === 0) return null;
        return (
          <section key={p} className="space-y-2">
            <h2 className="text-sm font-medium text-muted-foreground">
              {PROVIDER_LABELS[p]}
            </h2>
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {rows.map((row) => (
                <li key={row.id}>
                  <CredentialCard
                    credential={row}
                    canWrite={canWrite}
                    usageCount={usageMap[row.id] ?? 0}
                    usadaEm={row.id === doJev?.id ? jev?.tarefas : undefined}
                    avisoAoExcluir={row.id === doJev?.id ? jevDeleteWarning : undefined}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <AddCredentialDialog open={addOpen} onOpenChange={setAddOpen} />
    </div>
  );
}

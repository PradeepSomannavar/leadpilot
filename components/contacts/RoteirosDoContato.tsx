"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useEscolherNegocioDoRoteiro } from "@/hooks/contacts/useEscolherNegocioDoRoteiro";
import { useRoteirosDoContato } from "@/hooks/contacts/useRoteirosDoContato";
import { useT } from "@/hooks/i18n/useT";
import { rotuloDoStatus, tomDoStatus } from "@/lib/followup/eventos-legiveis";
import type { NegocioNaTela } from "@/lib/followup/negocio-do-roteiro";
import { ListChecks } from "@/lib/ui/icons";

interface Props {
  contactId: string;
  variante?: "ficha" | "painel";
}

function ChoiceOfDeal({
  contactId,
  enrollmentId,
  negocio: deal,
}: {
  contactId: string;
  enrollmentId: string;
  negocio: NegocioNaTela;
}) {
  const t = useT();
  const [chosen, setChosen] = useState("");
  const choose = useEscolherNegocioDoRoteiro(contactId);

  if (deal.vinculo !== null) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="roteiro-negocio-fixado">
        {t("Answers on the deal")}: {deal.vinculo.titulo ?? t("Untitled")}
      </p>
    );
  }

  if (!deal.escolha_pendente) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="roteiro-negocio-sem-card">
        {t(
          "This contact has no open deal: deal answers stay pending until one is opened.",
        )}
      </p>
    );
  }

  return (
    <div className="space-y-1 rounded-md border border-border p-2">
      <p className="text-xs text-muted-foreground">
        {t(
          "This contact has more than one open deal: until someone chooses, deal answers aren't saved.",
        )}
      </p>
      <select
        aria-label={t("Deal for this run")}
        data-testid="roteiro-escolha-do-negocio"
        className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        value={chosen}
        onChange={(e) => setChosen(e.target.value)}
      >
        <option value="">{t("Choose the deal")}</option>
        {deal.candidatos.map((c) => (
          <option key={c.id} value={c.id}>
            {c.titulo ?? t("Untitled")}
          </option>
        ))}
      </select>{" "}
      <Button
        type="button"
        size="sm"
        data-testid="roteiro-confirmar-negocio"
        disabled={chosen === "" || choose.isPending}
        onClick={() => {
          if (chosen === "") return;
          choose.mutate({ enrollmentId, leadId: chosen });
        }}
      >
        {t("Confirm deal")}
      </Button>
    </div>
  );
}

export function RoteirosDoContato({ contactId, variante: variantLocal = "ficha" }: Props) {
  const t = useT();
  const { activeOrg } = useAuth();
  const enabled = activeOrg?.modulos_ligados?.includes("fluxos_atendimento") === true;
  const { data, isLoading } = useRoteirosDoContato(contactId, enabled);

  if (!enabled) return null;
  if (isLoading) return <Skeleton className="h-16 w-full" />;
  if (!data || data.length === 0) return null;

  const compact = variantLocal === "painel";
  const content = (
    <div className="space-y-4" data-testid="roteiros-do-contato">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <ListChecks size={16} aria-hidden className="text-text-muted" />
        {t("Answers from support scripts")}
      </h3>
      {data.map((script) => (
        <section key={script.enrollment_id} className="space-y-2" data-testid={`roteiro-${script.enrollment_id}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">{script.nome}</p>
            <Badge variant={tomDoStatus(script.status)}>{rotuloDoStatus(script.status, t)}</Badge>
          </div>
          {script.negocio !== undefined && (
            <ChoiceOfDeal
              contactId={contactId}
              enrollmentId={script.enrollment_id}
              negocio={script.negocio}
            />
          )}
          <dl className={compact ? "space-y-1 text-sm" : "grid grid-cols-1 gap-2 text-sm md:grid-cols-2"}>
            {script.campos.map((field) => (
              <div key={field.key} data-testid={`roteiro-campo-${field.key}`}>
                <dt className="text-xs uppercase text-muted-foreground">{field.label}</dt>
                <dd className={field.valor === null ? "text-muted-foreground" : ""}>
                  {field.valor ??
                    (field.onde === "negocio" ? t("on the deal card") : t("not answered"))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );

  return compact ? content : <Card className="p-4">{content}</Card>;
}

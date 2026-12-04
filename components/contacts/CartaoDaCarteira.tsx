"use client";
import { useEffect, useId, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useCarteiraDoContato, useDefinirCarteira } from "@/hooks/contacts/useCarteiraDoContato";
import { useT } from "@/hooks/i18n/useT";
import { UsersThree } from "@/lib/ui/icons";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

interface Props {
  contactId: string;
}

export function CartaoDaCarteira({ contactId }: Props) {
  const t = useT();
  const portfolio = useCarteiraDoContato(contactId, true);
  const canChange = portfolio.data?.pode_alterar === true;
  const members = useAssignableMembers(true);
  const set = useDefinirCarteira(contactId);
  const idOfSelector = useId();

  const [selected, setSelected] = useState<string>("__sem_dono__");
  const ownerCurrent = portfolio.data?.dono_user_id ?? null;

  useEffect(() => {
    if (portfolio.data) setSelected(portfolio.data.dono_user_id ?? "__sem_dono__");
  }, [portfolio.data]);

  const memberOfOwner = (members.data ?? []).find((m) => m.user_id === ownerCurrent) ?? null;
  const nameOfOwner = memberOfOwner?.full_name ?? null;
  const account = portfolio.data?.qualificado === true;
  const selectedClean = selected === "__sem_dono__" ? null : selected;
  const changed = selectedClean !== ownerCurrent;

  if (portfolio.isError) return null;

  return (
    <Card className="p-4" data-testid="carteira-do-contato">
      <div className="flex items-start gap-3">
        <UsersThree size={20} weight="duotone" aria-hidden className="mt-0.5 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{t("Portfolio")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("The salesperson who owns this customer. Without an owner, support follows the usual flow.")}
          </p>

          {!portfolio.data ? (
            <Skeleton className="mt-3 h-6 w-40" />
          ) : ownerCurrent ? (
            <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="carteira-dono">
              <span className="text-sm">
                {t("Portfolio owner:")}{" "}
                <strong>{nameOfOwner ?? t("Team member")}</strong>
              </span>
              {!account && (
                <Badge variant="warning" data-testid="carteira-dono-inativo">
                  {t("Doesn't count: left the team or is read-only")}
                </Badge>
              )}
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground" data-testid="carteira-vazio">
              {t("No owning salesperson. Support follows the usual flow.")}
            </p>
          )}

          {canChange && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor={idOfSelector}>{t("Choose the owning salesperson")}</Label>
                <select
                  id={idOfSelector}
                  className="h-11 w-full lg:h-9 max-w-xs rounded-md border bg-background px-2 text-sm"
                  value={selected}
                  data-testid="carteira-seletor"
                  onChange={(e) => setSelected(e.target.value)}
                >
                  <option value="__sem_dono__">{t("No owning salesperson")}</option>
                  {(members.data ?? []).map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {rotuloDoMembro(m, t)}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                size="sm"
                disabled={!changed || set.isPending}
                data-testid="carteira-salvar"
                onClick={() => set.mutate(selectedClean)}
              >
                {set.isPending ? t("Saving...") : t("Save portfolio")}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

"use client";

import { toast } from "sonner";
import { flushSync } from "react-dom";
import { useOrganizationTransition } from "@/components/shell/OrganizationTransitionProvider";
import { useTransition } from "react";

import { setActiveOrg } from "@/app/actions/shell/setActiveOrg";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ArrowBendUpLeft, CaretDown } from "@/lib/ui/icons";

/** A VOLTA — o caminho de saída do wizard para quem tem outra organização. */
export function OtherOrganizations({
  outras,
}: {
  outras: Array<{ id: string; nome: string }>;
}) {
  const [isPending, startTransition] = useTransition();
  const t = useT();
  const transition = useOrganizationTransition();


  if (outras.length === 0) return null;

  const trocar = (id: string) =>
    startTransition(async () => {
      flushSync(() => transition.begin(t("Loading organization…")));
      try {
        const r = await setActiveOrg(id);
        if (!r.ok) throw new Error(r.error);
        window.location.assign("/app/inbox");
      } catch {
        transition.cancel();
        toast.error(t("Couldn't switch organizations. Try again."));
      }
    });

  // Uma organização só: a escolha já está feita, e um menu de um item é
  // cerimônia.
  if (outras.length === 1) {
    const unica = outras[0]!;
    return (
      <Button
        variant="ghost"
        size="sm"
        data-testid="sair-do-onboarding"
        disabled={isPending}
        onClick={() => trocar(unica.id)}
        className="gap-1.5"
      >
        <ArrowBendUpLeft size={14} weight="bold" aria-hidden />
        <span className="max-w-[180px] truncate">
          {t("Back to")} {unica.nome}
        </span>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-testid="sair-do-onboarding"
          disabled={isPending}
          className="gap-1.5"
        >
          <ArrowBendUpLeft size={14} weight="bold" aria-hidden />
          <span>{t("Go to another organization")}</span>
          <CaretDown size={12} aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[220px]">
        {outras.map((o) => (
          <DropdownMenuItem
            key={o.id}
            data-testid={`sair-do-onboarding-item-${o.id}`}
            onClick={() => trocar(o.id)}
          >
            <span className="truncate">{o.nome}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

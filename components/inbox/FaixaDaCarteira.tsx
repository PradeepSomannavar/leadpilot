"use client";

import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useCarteiraDoContato } from "@/hooks/contacts/useCarteiraDoContato";
import { useT } from "@/hooks/i18n/useT";
import { portfolioState, isPortfolioBannerVisible } from "@/lib/carteira/tela";
import { UsersThree } from "@/lib/ui/icons";

interface Props {
  contactId: string;
  quemAtendeId: string | null | undefined;
}

export function FaixaDaCarteira({ contactId, quemAtendeId: whoServesId }: Props) {
  const t = useT();
  const portfolio = useCarteiraDoContato(contactId, true);
  const members = useAssignableMembers(true);

  const ownerId = portfolio.data?.dono_user_id ?? null;
  const state = portfolioState(
    { dono_user_id: ownerId, qualificado: portfolio.data?.qualificado === true },
    whoServesId,
  );
  if (!isPortfolioBannerVisible(state)) return null;

  const member = (members.data ?? []).find((m) => m.user_id === ownerId) ?? null;
  const nameOfOwner = member?.full_name ?? t("another salesperson");

  return (
    <div
      role="status"
      data-testid="faixa-da-carteira"
      className="flex w-full items-center gap-2 rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-sm text-warning-fg"
    >
      <UsersThree size={16} weight="duotone" aria-hidden />
      <span className="min-w-0 break-words">
        {t("This customer belongs to {nome}'s portfolio.").replace("{nome}", nameOfOwner)}
      </span>
    </div>
  );
}

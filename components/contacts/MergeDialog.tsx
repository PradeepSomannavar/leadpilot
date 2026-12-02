"use client";
import { useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { roleAtLeast } from "@/lib/auth/types";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import {
  useContactDuplicates,
  type GrupoDuplicado,
} from "@/hooks/contacts/useContactDuplicates";
import { useMergeContacts } from "@/hooks/contacts/useMergeContacts";
import { useDispensarParecido } from "@/hooks/contacts/useDispensarParecido";
import { ApiError } from "@/lib/api/types";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { MotivoDeDuplicidade } from "@/lib/contacts/duplicados";
import { ComparacaoDeFichas } from "@/components/contacts/ComparacaoDeFichas";
import {
  ConfirmarJuncao,
  avisarResultadoDaJuncao,
} from "@/components/contacts/ConfirmarJuncao";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

const LABEL_OF_REASON: Record<MotivoDeDuplicidade, string> = {
  telefone: "same phone number",
  email: "same email",
  telefone_em_conflito: "phone number WhatsApp left in conflict",
  cpf: "same tax ID (CPF)",
  whatsapp: "same WhatsApp account",
  nome_parecido: "similar name",
};

function GroupOfDuplicates({
  grupo: group,
  onFundido: onMerged,
}: {
  grupo: GrupoDuplicado;
  onFundido: () => void;
}) {
  const t = useT();
  const merge = useMergeContacts();
  const [primary, setPrimary] = useState(group.principal_sugerido);
  const [confirming, setConfirming] = useState(false);

  const secondaryItems = group.contatos.map((c) => c.id).filter((id) => id !== primary);
  const contactPrimary = group.contatos.find((c) => c.id === primary);
  const nameOfWhoStays = contactPrimary ? rotuloDoContato(contactPrimary, t) : "";
  const namesAbsorbedItems = group.contatos
    .filter((c) => c.id !== primary)
    .map((c) => rotuloDoContato(c, t))
    .join(", ");

  async function mergeLocal() {
    setConfirming(false);
    try {
      const res = await merge.mutateAsync({
        primary_contact_id: primary,
        secondary_contact_ids: secondaryItems,
      });
      avisarResultadoDaJuncao(res.data, t);
      onMerged();
    } catch {
      /* showApiError já falou no toast */
    }
  }

  return (
    <div className="rounded-lg border border-border bg-surface p-3">
      <p className="mb-2 text-xs text-muted-foreground">
        {t("Grouped by")}: {group.motivos.map((m) => t(LABEL_OF_REASON[m])).join(", ")}
      </p>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {group.contatos.map((c) => (
          <label
            key={c.id}
            className={`flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm ${
              c.id === primary ? "border-primary bg-primary/5" : "border-border bg-card"
            }`}
          >
            <input
              type="radio"
              name={`principal-${group.chave}`}
              className="mt-1"
              checked={c.id === primary}
              onChange={() => setPrimary(c.id)}
              aria-label={t("Keep this record")}
            />
            <span className="min-w-0">
              <span className="block truncate font-medium">{rotuloDoContato(c, t)}</span>
              <span className="block truncate text-muted-foreground">{c.email ?? "—"}</span>
              <span className="block truncate text-muted-foreground">
                {c.phone_number ? phoneForDisplay(c.phone_number) : "—"}
              </span>
              {c.id === primary ? (
                <span className="mt-1 block text-xs font-medium text-primary">
                  {t("This one stays")}
                </span>
              ) : (
                <span className="mt-1 block text-xs text-muted-foreground">
                  {t("Will be merged into the one that stays")}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {t(
            "Conversations, messages, deals, and history move to the one that stays. The old record isn't deleted — it becomes a merge record. This can't be undone.",
          )}
        </p>
        <Button
          size="sm"
          onClick={() => setConfirming(true)}
          disabled={merge.isPending || secondaryItems.length === 0}
        >
          {merge.isPending ? t("Merging…") : t("Merge")}
        </Button>
      </div>

      <ConfirmarJuncao
        aberto={confirming}
        onAbertoChange={setConfirming}
        nomeDeQuemFica={nameOfWhoStays}
        nomesAbsorvidos={namesAbsorbedItems}
        pendente={merge.isPending}
        onConfirmar={() => void mergeLocal()}
      />
    </div>
  );
}

function GroupSimilar({
  grupo: groupLocal,
  onFundido: onMergedLocal,
  podeJuntar: canMerge,
}: {
  grupo: GrupoDuplicado;
  onFundido: () => void;
  podeJuntar: boolean;
}) {
  const t = useT();
  const merge = useMergeContacts();
  const dismiss = useDispensarParecido();
  const [primaryLocal, setPrimaryLocal] = useState(groupLocal.principal_sugerido);
  const [confirmingLocal, setConfirmingLocal] = useState(false);

  const [first, second] = groupLocal.contatos;
  const idA = first?.id ?? "";
  const idB = second?.id ?? "";
  const secondary = primaryLocal === idA ? idB : idA;
  const contactPrimaryLocal = groupLocal.contatos.find((c) => c.id === primaryLocal);
  const contactAbsorbed = groupLocal.contatos.find((c) => c.id !== primaryLocal);
  const nameOfWhoStaysLocal = contactPrimaryLocal ? rotuloDoContato(contactPrimaryLocal, t) : "";
  const nameAbsorbed = contactAbsorbed ? rotuloDoContato(contactAbsorbed, t) : "";

  async function mergeLocal2() {
    setConfirmingLocal(false);
    try {
      const res = await merge.mutateAsync({
        primary_contact_id: primaryLocal,
        secondary_contact_ids: [secondary],
      });
      avisarResultadoDaJuncao(res.data, t);
      onMergedLocal();
    } catch {
      /* showApiError já falou no toast */
    }
  }

  async function notAreASame() {
    try {
      await dismiss.mutateAsync([idA, idB]);
      toast.success(t("Suggestion dismissed."));
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        toast.warning(t("Only a manager can dismiss."));
      } else {
        showApiError(err);
      }
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-surface p-3">
      <p className="text-xs text-muted-foreground">
        {t("Grouped by")}: {t(LABEL_OF_REASON.nome_parecido)}
      </p>

      <ComparacaoDeFichas
        ids={[idA, idB]}
        principalId={primaryLocal}
        onEscolherPrincipal={canMerge ? setPrimaryLocal : undefined}
      />

      {canMerge ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void notAreASame()}
            disabled={dismiss.isPending}
          >
            {t("Not the same company")}
          </Button>
          <Button
            size="sm"
            onClick={() => setConfirmingLocal(true)}
            disabled={merge.isPending || !secondary}
          >
            {merge.isPending ? t("Merging…") : t("Merge")}
          </Button>
          <ConfirmarJuncao
            aberto={confirmingLocal}
            onAbertoChange={setConfirmingLocal}
            nomeDeQuemFica={nameOfWhoStaysLocal}
            nomesAbsorvidos={nameAbsorbed}
            pendente={merge.isPending}
            onConfirmar={() => void mergeLocal2()}
          />
        </div>
      ) : null}
    </div>
  );
}

export function MergeDialog({ open, onOpenChange }: Props) {
  const t = useT();
  const q = useContactDuplicates(open);
  const canMergeLocal = roleAtLeast(useActiveOrg()?.role, "manager");
  const groups = q.data?.data ?? [];
  const strongItems = groups.filter((g) => !g.motivos.includes("nome_parecido"));
  const similar = groups.filter((g) => g.motivos.includes("nome_parecido"));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Duplicate contacts")}</DialogTitle>
          <DialogDescription>
            {t(
              "The same person registered twice. Choose which record stays; the other is merged in without losing history.",
            )}
          </DialogDescription>
        </DialogHeader>

        {q.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : strongItems.length === 0 && similar.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("No duplicate contacts found.")}
          </p>
        ) : (
          <div className="space-y-3">
            {strongItems.map((groupLocal2) => (
              <GroupOfDuplicates
                key={groupLocal2.chave}
                grupo={groupLocal2}
                onFundido={() => void q.refetch()}
              />
            ))}

            {similar.length > 0 ? (
              <section
                data-testid="parecidos-confira"
                className="space-y-3 border-t border-border pt-4"
              >
                <div>
                  <h3 className="text-sm font-semibold">{t("Similar — check")}</h3>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "Records with similar names. Compare the data side by side before merging: it may just be a company with a similar name.",
                    )}
                  </p>
                </div>
                {similar.map((groupLocal3) => (
                  <GroupSimilar
                    key={groupLocal3.chave}
                    grupo={groupLocal3}
                    onFundido={() => void q.refetch()}
                    podeJuntar={canMergeLocal}
                  />
                ))}
              </section>
            ) : null}
          </div>
        )}

        {q.data?.meta?.varreu_tudo === false ? (
          <p className="text-xs text-muted-foreground">
            {t(
              "Showing duplicates among the oldest contacts. Merge these and reopen to see the next ones.",
            )}
          </p>
        ) : null}

        {q.data?.meta?.sugestao_por_nome === false ? (
          <p className="text-xs text-muted-foreground" data-testid="sugestao-por-nome-desligada">
            {t(
              "Name suggestion is off. To see the \"Similar — check\" section, turn on the option in Settings › Support.",
            )}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

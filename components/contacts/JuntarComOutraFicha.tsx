"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/hooks/i18n/useT";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { useContactList } from "@/hooks/contacts/useContactList";
import { useMergeContacts } from "@/hooks/contacts/useMergeContacts";
import type { Contact } from "@/lib/types/contacts";
import { ComparacaoDeFichas } from "@/components/contacts/ComparacaoDeFichas";
import {
  ConfirmarJuncao,
  avisarResultadoDaJuncao,
} from "@/components/contacts/ConfirmarJuncao";

type RecordCurrent = Pick<Contact, "id" | "name" | "display_name" | "phone_number">;

interface Props {
  contatoAtual: RecordCurrent;
  open: boolean;
  onOpenChange: (openLocal: boolean) => void;
}

const WAIT_OF_SEARCH_MS = 300;

function ResultsOfSearch({
  busca: searchLocal,
  contatoAtualId: contactCurrentId,
  onComparar: onCompare,
}: {
  busca: string;
  contatoAtualId: string;
  onComparar: (c: Contact) => void;
}) {
  const t = useT();
  const q = useContactList({ search: searchLocal, limit: 10 });

  if (q.isLoading) return <Skeleton className="h-16 w-full" />;
  if (q.isError) {
    return <p className="text-sm text-error-fg">{t("We couldn't search right now.")}</p>;
  }

  const candidates = (q.data?.pages.flatMap((p) => p.data) ?? []).filter(
    (c) => c.id !== contactCurrentId && !c.is_anonymized && !c.is_merged_into,
  );

  if (candidates.length === 0) {
    return <p className="py-4 text-center text-sm text-muted-foreground">{t("No record found.")}</p>;
  }

  return (
    <ul className="divide-y divide-border">
      {candidates.map((c) => (
        <li key={c.id} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{rotuloDoContato(c, t)}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {c.phone_number ? phoneForDisplay(c.phone_number) : (c.email ?? "—")}
            </span>
          </span>
          <Button size="sm" variant="outline" onClick={() => onCompare(c)}>
            {t("Compare")}
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function JuntarComOutraFicha({ contatoAtual: contactCurrent, open, onOpenChange }: Props) {
  const t = useT();
  const router = useRouter();
  const merge = useMergeContacts();
  const [term, setTerm] = useState("");
  const [searchLocal2, setSearch] = useState("");
  const [chosen, setChosen] = useState<Contact | null>(null);
  const [primary, setPrimary] = useState(contactCurrent.id);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    const h = setTimeout(() => setSearch(term.trim()), WAIT_OF_SEARCH_MS);
    return () => clearTimeout(h);
  }, [term]);

  function close(openLocal2: boolean) {
    if (!openLocal2) {
      setTerm("");
      setSearch("");
      setChosen(null);
      setPrimary(contactCurrent.id);
      setConfirming(false);
    }
    onOpenChange(openLocal2);
  }

  function compare(c: Contact) {
    setChosen(c);
    setPrimary(contactCurrent.id);
  }

  const absorbed = primary === contactCurrent.id ? chosen : contactCurrent;
  const nameOfWhoStays = rotuloDoContato(
    primary === contactCurrent.id ? contactCurrent : chosen,
    t,
  );
  const nameOfAbsorbed = absorbed ? rotuloDoContato(absorbed, t) : "";

  async function mergeLocal() {
    if (!chosen) return;
    setConfirming(false);
    const secondary = primary === contactCurrent.id ? chosen.id : contactCurrent.id;
    try {
      const res = await merge.mutateAsync({
        primary_contact_id: primary,
        secondary_contact_ids: [secondary],
      });
      avisarResultadoDaJuncao(res.data, t);
      close(false);
      if (secondary === contactCurrent.id) {
        router.push(`/app/contacts/${primary}`);
      }
    } catch {
      /* showApiError já falou no toast */
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Merge with another record")}</DialogTitle>
          <DialogDescription>
            {t("Choose the record that will be absorbed. Check both records before merging.")}
          </DialogDescription>
        </DialogHeader>

        {chosen === null ? (
          <div className="space-y-3">
            <Input
              type="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder={t("Search by name or phone…")}
              aria-label={t("Search by name or phone…")}
              autoFocus
            />
            {searchLocal2.length < 2 ? (
              <p className="text-sm text-muted-foreground">
                {t("Type a name or phone to find the other record.")}
              </p>
            ) : (
              <ResultsOfSearch
                busca={searchLocal2}
                contatoAtualId={contactCurrent.id}
                onComparar={compare}
              />
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <ComparacaoDeFichas
              ids={[contactCurrent.id, chosen.id]}
              principalId={primary}
              onEscolherPrincipal={setPrimary}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="ghost" size="sm" onClick={() => setChosen(null)}>
                {t("Back to search")}
              </Button>
              <Button size="sm" onClick={() => setConfirming(true)} disabled={merge.isPending}>
                {merge.isPending ? t("Merging…") : t("Merge")}
              </Button>
            </div>
            <ConfirmarJuncao
              aberto={confirming}
              onAbertoChange={setConfirming}
              nomeDeQuemFica={nameOfWhoStays}
              nomesAbsorvidos={nameOfAbsorbed}
              pendente={merge.isPending}
              onConfirmar={() => void mergeLocal()}
            />
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

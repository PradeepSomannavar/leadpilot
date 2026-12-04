"use client";

import { useEffect, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";
import { useContactList } from "@/hooks/contacts/useContactList";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { X } from "@/lib/ui/icons";
import type { Contact } from "@/lib/types/contacts";


const RESULTS_IN_SCREEN = 8;

interface Props {
  escolhido: Contact | null;
  onEscolher: (contact: Contact | null) => void;
}

export function SeletorDeContato({ escolhido: chosen, onEscolher: onChoose }: Props) {
  const t = useT();
  const [term, setTerm] = useState("");
  const [searchLocal, setSearch] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setSearch(term.trim()), 250);
    return () => clearTimeout(id);
  }, [term]);

  const list = useContactList(searchLocal ? { search: searchLocal } : { limit: RESULTS_IN_SCREEN });
  const matches = (list.data?.pages.flatMap((p) => p.data) ?? [])
    .filter((c) => !c.is_anonymized)
    .slice(0, RESULTS_IN_SCREEN);

  function choose(contactLocal: Contact) {
    onChoose(contactLocal);
    setTerm("");
    setCreating(false);
  }

  if (chosen) {
    return (
      <div className="space-y-2">
        <Label>{t("Contact")}</Label>
        <div className="flex items-center justify-between rounded-md border px-3 py-2">
          <div className="min-w-0">
            <p className="truncate text-sm">{rotuloDoContato(chosen, t)}</p>
            {chosen.phone_number && (
              <p className="truncate text-xs text-muted-foreground">
                {phoneForDisplay(chosen.phone_number)}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("Change contact")}
            onClick={() => onChoose(null)}
          >
            <X size={16} />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="contato-do-lead">{t("Contact")}</Label>
      <Input
        id="contato-do-lead"
        placeholder={t("Search by name or phone")}
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      {matches.length > 0 && (
        <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
          {matches.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted"
                onClick={() => choose(c)}
              >
                <span className="text-sm">{rotuloDoContato(c, t)}</span>
                {c.phone_number && (
                  <span className="text-xs text-muted-foreground">
                    {phoneForDisplay(c.phone_number)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {searchLocal !== "" && matches.length === 0 && !list.isLoading && (
        <p className="text-xs text-muted-foreground">{t("No contacts with that name or phone.")}</p>
      )}
      <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
        {t("Create contact")}
      </Button>
      {creating && (
        <NewContactDialog
          key={term}
          open
          onOpenChange={setCreating}
          nomeInicial={term}
          onCriado={choose}
          permitirIniciarConversa={false}
        />
      )}
    </div>
  );
}

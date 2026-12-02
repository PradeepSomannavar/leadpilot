"use client";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useT } from "@/hooks/i18n/useT";
import { Check, PencilSimple, Tag, Users, X } from "@/lib/ui/icons";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

interface Props {
  quantidade: number;
  pendente: boolean;
  onAdicionarEtiqueta: (tag: string) => void;
  onRemoverEtiqueta: (tag: string) => void;
  onMudarResponsavel?: (ownerUserId: string) => void;
  onPreencherCampo: (keyLocal: string, valueLocal: string) => void;
  onLimpar: () => void;
}

export function BarraDeContatosEmLote({
  quantidade: quantity,
  pendente: pending,
  onAdicionarEtiqueta: onAddTag,
  onRemoverEtiqueta: onRemoveTag,
  onMudarResponsavel: onChangeOwner,
  onPreencherCampo: onFillField,
  onLimpar: onClear,
}: Props) {
  const t = useT();
  const [tagOpen, setTagOpen] = useState<false | "add" | "remove">(false);
  const [tag, setTag] = useState("");
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [destination, setDestination] = useState("");
  const [fieldOpen, setFieldOpen] = useState(false);
  const [keyLocal2, setKey] = useState("");
  const [valueLocal2, setValue] = useState("");
  const members = useAssignableMembers(ownerOpen);
  const list = members.data ?? [];

  if (quantity === 0) return null;

  const closeTag = () => {
    setTagOpen(false);
    setTag("");
  };
  const confirmTag = () => {
    const clean = tag.trim();
    if (!clean) return;
    if (tagOpen === "add") onAddTag(clean);
    else if (tagOpen === "remove") onRemoveTag(clean);
    closeTag();
  };
  const closeOwner = () => {
    setOwnerOpen(false);
    setDestination("");
  };
  const confirmOwner = () => {
    if (!destination || !onChangeOwner) return;
    onChangeOwner(destination);
    closeOwner();
  };
  const closeField = () => {
    setFieldOpen(false);
    setKey("");
    setValue("");
  };
  const confirmField = () => {
    if (!keyLocal2.trim()) return;
    onFillField(keyLocal2.trim(), valueLocal2);
    closeField();
  };

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 border-b border-border bg-surface-elevated px-3 py-2"
      role="toolbar"
      aria-label={t("Bulk actions")}
      data-testid="barra-de-contatos-em-lote"
    >
      <span className="mr-1 text-xs font-medium text-foreground">
        {quantity === 1
          ? t("1 contact selected")
          : `${quantity} ${t("contacts selected")}`}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={pending} data-testid="lote-mais-acoes">
            {t("More actions")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel>{t("Bulk actions")}</DropdownMenuLabel>
          <DropdownMenuItem
            onSelect={() => setTagOpen("add")}
            data-testid="lote-adicionar-etiqueta"
          >
            <Tag size={14} className="mr-2" aria-hidden />
            {t("Add tag")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => setTagOpen("remove")}
            data-testid="lote-remover-etiqueta"
          >
            <Tag size={14} className="mr-2" aria-hidden />
            {t("Remove tag")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {onChangeOwner && (
            <DropdownMenuItem
              onSelect={() => setOwnerOpen(true)}
              data-testid="lote-mudar-responsavel"
            >
              <Users size={14} className="mr-2" aria-hidden />
              {t("Change owner")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => setFieldOpen(true)}
            data-testid="lote-preencher-campo"
          >
            <PencilSimple size={14} className="mr-2" aria-hidden />
            {t("Fill in custom field")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        size="sm"
        variant="ghost"
        onClick={onClear}
        className="ml-auto"
        aria-label={t("Clear selection")}
        data-testid="lote-limpar"
      >
        <X size={14} aria-hidden />
      </Button>

      <Dialog
        open={tagOpen !== false}
        onOpenChange={(v) => {
          if (!v) closeTag();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {tagOpen === "remove" ? t("Remove tag") : t("Add tag")}
            </DialogTitle>
            <DialogDescription>
              {tagOpen === "remove"
                ? t("The tag is removed from the selected contacts the same way as individual editing, with an audit per contact.")
                : t("The tag is added to the selected contacts the same way as individual editing, with an audit per contact.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="lote-tag">{t("Tag")}</Label>
            <Input
              id="lote-tag"
              value={tag}
              maxLength={40}
              onChange={(e) => setTag(e.target.value)}
              data-testid="lote-tag-input"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeTag}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={confirmTag}
              disabled={pending || tag.trim().length === 0}
              data-testid="lote-tag-confirmar"
            >
              <Check size={14} className="mr-1.5" aria-hidden />
              {tagOpen === "remove" ? t("Remove") : t("Add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={ownerOpen}
        onOpenChange={(v) => {
          if (!v) closeOwner();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Change owner")}</DialogTitle>
            <DialogDescription>
              {t("Each contact is put into the portfolio the same way as from the record, and the owner is validated one by one.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="lote-responsavel">{t("For whom")}</Label>
            <Select value={destination} onValueChange={setDestination}>
              <SelectTrigger id="lote-responsavel">
                <SelectValue placeholder={t("Choose an agent")} />
              </SelectTrigger>
              <SelectContent>
                {list.map((m) => (
                  <SelectItem key={m.user_id} value={m.user_id}>
                    {rotuloDoMembro(m, t)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!members.isLoading && list.length === 0 && (
              <p className="text-xs text-text-subtle">{t("No agent available.")}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeOwner}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={confirmOwner}
              disabled={pending || destination.length === 0}
              data-testid="lote-responsavel-confirmar"
            >
              <Check size={14} className="mr-1.5" aria-hidden />
              {t("Apply")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={fieldOpen}
        onOpenChange={(v) => {
          if (!v) closeField();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Fill in custom field")}</DialogTitle>
            <DialogDescription>
              {t("The field is saved the same way as individual editing; the contact's other fields stay.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="lote-campo-chave">{t("Field")}</Label>
              <Input
                id="lote-campo-chave"
                value={keyLocal2}
                maxLength={80}
                onChange={(e) => setKey(e.target.value)}
                data-testid="lote-campo-chave"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lote-campo-valor">{t("Value")}</Label>
              <Input
                id="lote-campo-valor"
                value={valueLocal2}
                maxLength={500}
                onChange={(e) => setValue(e.target.value)}
                data-testid="lote-campo-valor"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeField}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={confirmField}
              disabled={pending || keyLocal2.trim().length === 0}
              data-testid="lote-campo-confirmar"
            >
              <Check size={14} className="mr-1.5" aria-hidden />
              {t("Apply")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

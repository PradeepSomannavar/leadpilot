"use client";
/** O painel "Iniciar conversa" do Inbox (issue #2813). */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  type AlvoDeConversa,
  useConversaNovaComEscolhaDeCanal,
} from "@/components/channels/SeletorDeCanalParaConversa";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api/client";
import { normalizePhoneBR, phoneForDisplay, samePhone } from "@/lib/channels/phone-variants";
import { rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { assumirConversaAoAbrir } from "@/lib/inbox/assumir-conversa-ao-abrir";
import { ChatCircle, UserCircle, Users } from "@/lib/ui/icons";
import { useAuth, usePermission } from "@/hooks/auth/AuthProvider";
import { useContactList } from "@/hooks/contacts/useContactList";
import { useT } from "@/hooks/i18n/useT";
import { useMessageTemplates } from "@/hooks/inbox/useMessageTemplates";
import type { Contact } from "@/lib/types/contacts";
import { cn } from "@/lib/utils";

/** O corpo do painel — os três campos que o operador preenche. */
function CorpoDoPainel({
  abrindo,
  aoConfirmar,
  aoCancelar,
}: {
  abrindo: boolean;
  aoConfirmar: (dados: { alvo: AlvoDeConversa; mensagem: string }) => void;
  aoCancelar: () => void;
}) {
  const t = useT();
  const [termo, setTermo] = useState("");
  const [termoBuscado, setTermoBuscado] = useState("");
  const [nome, setNome] = useState("");
  const [mensagem, setMensagem] = useState("");
  // `""` é o valor que o Radix lê como "nada escolhido" e troca pelo placeholder,
  // que é o rótulo visível do gatilho. Um valor que não é `SelectItem` deixaria a caixa vazia.
  const [modelo, setModelo] = useState("");
  const [contatoEscolhido, setContatoEscolhido] = useState<Contact | null>(null);

  /**
   * A busca anda 250 ms atrás da digitação: cada tecla é uma ida ao servidor, e
   * a lista de contatos de uma operação real é grande.
   */
  useEffect(() => {
    const id = setTimeout(() => setTermoBuscado(termo.trim()), 250);
    return () => clearTimeout(id);
  }, [termo]);

  const busca = useContactList({ search: termoBuscado || undefined, limit: 20 });
  const contatos = useMemo(
    () =>
      (busca.data?.pages.flatMap((pagina) => pagina.data) ?? []).filter(
        (c) => !c.is_anonymized && Boolean(c.phone_number),
      ),
    [busca.data],
  );

  const telefone = normalizePhoneBR(termo);

  /** O número digitado já é de alguém da base? Então a ficha é DELA. */
  const contatoDoTelefone = useMemo(() => {
    if (!telefone) return null;
    return contatos.find((c) => c.phone_number && samePhone(c.phone_number, telefone)) ?? null;
  }, [contatos, telefone]);

  const alvoContato = contatoEscolhido ?? contatoDoTelefone;
  const outros = contatos.filter((c) => c.id !== alvoContato?.id);

  const modelos = useMessageTemplates();
  const listaDeModelos = modelos.data ?? [];

  const alvo: AlvoDeConversa | null = alvoContato
    ? { contact_id: alvoContato.id }
    : telefone
      ? { phone_number: telefone, ...(nome.trim() ? { name: nome.trim() } : {}) }
      : null;

  return (
    <>
      <div className="space-y-4">
        {/* ── Passo 1: para quem ─────────────────────────────────────────── */}
        <div className="space-y-1.5">
          <Label htmlFor="iniciar-conversa-para-quem">{t("For whom")}</Label>
          <Input
            id="iniciar-conversa-para-quem"
            value={termo}
            autoComplete="off"
            placeholder={t("Phone or contact name")}
            onChange={(evento) => {
              setTermo(evento.target.value);
              setContatoEscolhido(null);
            }}
          />

          {alvoContato ? (
            <div
              className={cn(
                "flex items-center gap-2 rounded-lg border border-primary bg-primary/5 px-3 py-2",
                "text-sm",
              )}
            >
              <UserCircle size={16} weight="regular" aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {t("Existing contact")}: {rotuloParaAEquipe(alvoContato, t)}
              </span>
            </div>
          ) : telefone ? (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <UserCircle size={16} weight="regular" aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {t("New contact")}: {phoneForDisplay(telefone)}
              </span>
            </div>
          ) : null}

          {outros.length > 0 && (
            <div className="max-h-40 space-y-1 overflow-y-auto pt-1">
              {outros.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-left text-sm",
                    "hover:border-accent hover:bg-accent-soft",
                  )}
                  onClick={() => setContatoEscolhido(c)}
                >
                  <Users size={16} weight="regular" aria-hidden className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{rotuloParaAEquipe(c, t)}</span>
                  {c.phone_number && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {phoneForDisplay(c.phone_number)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {termoBuscado.length >= 2 && !busca.isFetching && outros.length === 0 && !alvoContato && (
            <p className="text-xs text-muted-foreground">{t("No contact found")}</p>
          )}
        </div>

        {/* ── Passo 3: nome do contato novo e primeira mensagem ───────────── */}
        {!alvoContato && (
          <div className="space-y-1.5">
            <Label htmlFor="iniciar-conversa-nome">{t("Name (optional)")}</Label>
            <Input
              id="iniciar-conversa-nome"
              value={nome}
              autoComplete="off"
              placeholder={t("How the contact appears in the CRM")}
              onChange={(evento) => setNome(evento.target.value)}
            />
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="iniciar-conversa-mensagem">{t("First message")}</Label>
            {listaDeModelos.length > 0 && (
              <Select
                value={modelo}
                onValueChange={(escolhido) => {
                  setModelo(escolhido);
                  const achado = listaDeModelos.find((m) => m.id === escolhido);
                  if (achado) setMensagem(achado.body);
                }}
              >
                <SelectTrigger
                  className="h-7 w-auto gap-1 text-xs"
                  aria-label={t("Use a message template")}
                >
                  <SelectValue placeholder={t("Use a message template")} />
                </SelectTrigger>
                <SelectContent>
                  {listaDeModelos.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <Textarea
            id="iniciar-conversa-mensagem"
            value={mensagem}
            rows={3}
            placeholder={t("What to tell the contact (optional)")}
            onChange={(evento) => setMensagem(evento.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("The conversation opens assigned to you: the AI does not take over this service.")}
          </p>
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={abrindo} onClick={aoCancelar}>
          {t("Cancel")}
        </Button>
        <Button
          type="button"
          disabled={!alvo || abrindo}
          aria-busy={abrindo}
          onClick={() => {
            if (alvo) aoConfirmar({ alvo, mensagem: mensagem.trim() });
          }}
        >
          {abrindo ? t("Opening…") : t("Create conversation")}
        </Button>
      </DialogFooter>
    </>
  );
}

export function IniciarConversaDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { user } = useAuth();
  /** A primeira mensagem, lida no `aoAbrir` — quando a conversa já existe. */
  const primeiraMensagem = useRef("");

  const { iniciarConversa, abrindo, seletor } = useConversaNovaComEscolhaDeCanal({
    aoAbrir: async (conversationId) => {
      /**
       * ATRIBUIR antes de qualquer mensagem. `expected_assignee: null` é o
       * contrato de "assuma se estiver livre" — o dono passa a ser quem iniciou …
       */
      const assumiu = await assumirConversaAoAbrir(conversationId, { userId: user.id, t });

      const texto = primeiraMensagem.current.trim();
      if (texto && assumiu) {
        try {
          await apiClient.post("/api/v1/messages", { conversation_id: conversationId, body: texto });
        } catch {
          // A conversa existe: perder a primeira frase é ruim, perder a tela é
          // pior. O erro é dito, e o atendente continua onde precisa estar.
          toast.error(t("The conversation opened, but the first message could not be sent."));
        }
      }

      await qc.invalidateQueries({ queryKey: ["conversations"] });
      onOpenChange(false);
      router.push(`/app/inbox?id=${conversationId}`);
    },
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("New conversation")}</DialogTitle>
            <DialogDescription>
              {t(
                "Say who it is for and what to say. You choose the outgoing channel when there is more than one number.",
              )}
            </DialogDescription>
          </DialogHeader>
          <CorpoDoPainel
            abrindo={abrindo}
            aoCancelar={() => onOpenChange(false)}
            aoConfirmar={({ alvo, mensagem }) => {
              primeiraMensagem.current = mensagem;
              void iniciarConversa(alvo);
            }}
          />
        </DialogContent>
      </Dialog>

      {/* O seletor de canal (#2382) POR CIMA do painel: cancelar volta para os
          campos preenchidos, em vez de jogar fora o que já foi digitado. */}
      {seletor}
    </>
  );
}

/** O botão do topo da lista do Inbox, com o painel atrás dele. */
export function BotaoIniciarConversa() {
  const t = useT();
  const podeIniciar = usePermission("inbox.claim");
  const [aberto, setAberto] = useState(false);

  if (!podeIniciar) return null;

  return (
    <>
      <div className="px-3 pt-3">
        <Button
          type="button"
          variant="outline"
          className="w-full justify-center gap-2"
          onClick={() => setAberto(true)}
        >
          <ChatCircle size={16} weight="regular" aria-hidden />
          {t("Start conversation")}
        </Button>
      </div>
      <IniciarConversaDialog open={aberto} onOpenChange={setAberto} />
    </>
  );
}

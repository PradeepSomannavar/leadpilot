"use client";
/**
 * Conexões › Grupos: quais grupos deste número aparecem na inbox. A rota
 * `GET/PUT /api/v1/channel-sessions/[id]/groups` já exige gerente+
 * (`requireRole("manager", ...)`); esta tela só monta atrás desse mesmo botão,
 * que `ConnectionsClient` só mostra dentro de `/app/connections` — página que
 * já barra quem é menos que admin (`app/app/connections/page.tsx`). Não há
 * segunda leitura de papel aqui: seria uma fonte paralela do mesmo dado.
 *
 * Duas chaves por grupo, e por isso o texto do cabeçalho diz as duas: a de
 * CIMA é quem entra na inbox (e mexe no filtro do WhatsApp — por isso a
 * confirmação de volume), a de BAIXO é só a IA passar a responder (#2729), e
 * ela só existe em grupo já LIGADO — em grupo fora da fila não há mensagem
 * nenhuma para a IA responder.
 *
 * Um número pode estar em 100+ grupos: a lista SEMPRE rola dentro do próprio
 * container (`overflow-y-auto` + `min-h-0 flex-1`), nunca a folha inteira —
 * cabeçalho, busca, contador e ações continuam visíveis. Sem isso, grupo além
 * da dobra do viewport era inalcançável.
 */
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

interface Grupo {
  chatId: string;
  subject: string | null;
  enabled: boolean;
  enabledAt: string | null;
  presente: boolean;
  /**
   * #2729 — a chave POR GRUPO "Permitir que a IA responda neste grupo".
   * Opcional de propósito: um servidor que ainda não atualizou não manda a
   * coluna, e "ausente" é a mesma coisa que desligada (a régua do servidor é
   * `=== true`, falha fechada).
   */
  iaResponde?: boolean;
}

const AVISO_DE_VOLUME =
  "From now on, this number's WhatsApp will send messages from every group to the system. Only enabled groups appear in the chat; the others are discarded.";

const AVISO_DE_DESLIGAR_TODOS =
  "All enabled groups for this number will stop appearing in the chat, and the number will stop receiving group messages.";

const AVISO_DE_FAMILIA_AO_LIGAR_TODOS =
  "Personal and family groups in this list will also appear in the chat. Use the search to select only client groups before confirming.";

/**
 * O PUT sequencial de "Desligar todos"/"Ligar todos" — mesmo loop para os
 * dois, extraído para não duplicar a regra: NUNCA em paralelo (o servidor
 * decide o filtro de grupo do WhatsApp contando linhas `enabled`, e duas
 * escritas concorrentes brigariam por essa contagem), para no primeiro erro.
 * Quem chama decide o `enabled` de destino e observa o progresso.
 */
async function executarPutEmLote(
  channelId: string,
  alvos: Grupo[],
  enabled: boolean,
  onProgresso: (atual: number, total: number) => void,
): Promise<{ concluidos: number; falhou: Grupo | null }> {
  let concluidos = 0;
  for (const g of alvos) {
    onProgresso(concluidos + 1, alvos.length);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group_chat_id: g.chatId, subject: g.subject, enabled }),
    });
    if (!res.ok) return { concluidos, falhou: g };
    concluidos++;
  }
  return { concluidos, falhou: null };
}

/** Busca insensível a maiúscula/minúscula e a acento: "grupo sao" acha "Grupo São". */
function normalizarBusca(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function GruposSheet({
  channelId,
  onClose,
}: {
  channelId: string;
  onClose: () => void;
}) {
  const t = useT();
  const [grupos, setGrupos] = useState<Grupo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, setPendente] = useState<Grupo | null>(null);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [confirmarDesligarTodos, setConfirmarDesligarTodos] = useState(false);
  const [confirmarLigarTodos, setConfirmarLigarTodos] = useState<{
    alvos: Grupo[];
    mostrarAvisoDeVolume: boolean;
  } | null>(null);
  const [progresso, setProgresso] = useState<{
    atual: number;
    total: number;
    acao: "ligar" | "desligar";
  } | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`);
    const j = (await res.json().catch(() => null)) as { data?: Grupo[] } | null;
    if (!res.ok || !j?.data) {
      setErro(
        res.status === 502
          ? t("This number's WhatsApp didn't respond. Check that it's connected and try again.")
          : t("I couldn't read this number's groups."),
      );
      return;
    }
    setGrupos(j.data);
  }, [channelId, t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function gravar(g: Grupo, enabled: boolean) {
    setSalvando(g.chatId);
    setErro(null);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group_chat_id: g.chatId, subject: g.subject, enabled }),
    });
    setSalvando(null);
    if (!res.ok) {
      setErro(
        res.status === 502
          ? t("WhatsApp didn't confirm the change. Nothing was changed; try again.")
          : t("Couldn't save."),
      );
      return;
    }
    setGrupos((atual) => atual?.map((x) => (x.chatId === g.chatId ? { ...x, enabled } : x)) ?? null);
  }

  function alternar(g: Grupo, enabled: boolean) {
    const nenhumLigado = !(grupos ?? []).some((x) => x.enabled);
    if (enabled && nenhumLigado) {
      setPendente(g);
      return;
    }
    void gravar(g, enabled);
  }

  /**
   * #2729 — a segunda chave, a da IA. Mesmo PUT da rota de grupos, mas o body
   * traz `ia_responde` e NUNCA `enabled`: esta chave é preferência local, não
   * mexe no filtro do WhatsApp (nenhuma confirmação de volume, nenhuma ida ao
   * transporte). Recusa da rota (409 `grupo_desligado`, o grupo saiu da fila
   * entre o GET e o clique) mantém a chave como estava e mostra o erro — o
   * estado novo só entra no local depois do servidor confirmar.
   */
  async function alternarIa(g: Grupo, iaResponde: boolean) {
    setSalvando(g.chatId);
    setErro(null);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group_chat_id: g.chatId, subject: g.subject, ia_responde: iaResponde }),
    });
    setSalvando(null);
    if (!res.ok) {
      setErro(
        res.status === 502
          ? t("WhatsApp didn't confirm the change. Nothing was changed; try again.")
          : t("Couldn't save."),
      );
      return;
    }
    setGrupos((atual) => atual?.map((x) => (x.chatId === g.chatId ? { ...x, iaResponde } : x)) ?? null);
  }

  /**
   * Desliga todos os grupos ligados. Sempre recarrega a lista do GET no fim,
   * sucesso ou não — a mensagem de falha (se houver) é só ARMADA antes do
   * reload e aplicada DEPOIS, senão o `carregar()` do `finally` (que limpa
   * `erro` no início) a apagaria antes de qualquer um vê-la.
   */
  async function desligarTodos() {
    const alvos = (grupos ?? []).filter((g) => g.enabled);
    setConfirmarDesligarTodos(false);
    setErro(null);
    setProgresso({ atual: 0, total: alvos.length, acao: "desligar" });
    let mensagemDeFalha: string | null = null;
    try {
      const { concluidos, falhou } = await executarPutEmLote(channelId, alvos, false, (atual, total) =>
        setProgresso({ atual, total, acao: "desligar" }),
      );
      if (falhou) {
        const rotulo = falhou.subject ?? t("Unnamed group");
        mensagemDeFalha = `${t("Could not turn off all groups.")} ${t("Failed at")} "${rotulo}" ${t("after turning off")} ${concluidos}.`;
      }
    } finally {
      setProgresso(null);
      await carregar();
      if (mensagemDeFalha) setErro(mensagemDeFalha);
    }
  }

  /**
   * Liga todos os grupos VISÍVEIS (respeitando a busca) que ainda estão
   * desligados — nunca os já ligados nem os que a busca escondeu. Mesma
   * regra de `desligarTodos`: sequencial, para no primeiro erro, sempre
   * recarrega no fim. O aviso de volume (quando nenhum grupo estava ligado
   * ainda) já foi mostrado na confirmação; não repete durante o loop.
   */
  async function ligarTodos(alvos: Grupo[]) {
    setConfirmarLigarTodos(null);
    setErro(null);
    setProgresso({ atual: 0, total: alvos.length, acao: "ligar" });
    let mensagemDeFalha: string | null = null;
    try {
      const { concluidos, falhou } = await executarPutEmLote(channelId, alvos, true, (atual, total) =>
        setProgresso({ atual, total, acao: "ligar" }),
      );
      if (falhou) {
        const rotulo = falhou.subject ?? t("Unnamed group");
        mensagemDeFalha = `${t("Could not turn on all groups.")} ${t("Failed at")} "${rotulo}" ${t("after turning on")} ${concluidos}.`;
      }
    } finally {
      setProgresso(null);
      await carregar();
      if (mensagemDeFalha) setErro(mensagemDeFalha);
    }
  }

  const ligados = (grupos ?? []).filter((g) => g.enabled).length;
  const total = grupos?.length ?? 0;

  const filtrados = useMemo(() => {
    const alvo = normalizarBusca(busca);
    return (grupos ?? []).filter((g) =>
      normalizarBusca(g.subject ?? t("Unnamed group")).includes(alvo),
    );
  }, [grupos, busca, t]);

  // "Ligar todos" age sempre sobre os VISÍVEIS (respeitando a busca) que
  // ainda estão desligados — nunca sobre um já ligado nem sobre um que a
  // busca escondeu.
  const alvosParaLigar = useMemo(() => filtrados.filter((g) => !g.enabled), [filtrados]);

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex h-full w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{t("Groups")}</SheetTitle>
          <SheetDescription>
            {t(
              "Enabled groups appear in the chat for agents to reply. The AI only replies in a group when you turn on each group's key.",
            )}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-2 pb-2 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" size="sm" onClick={() => void carregar()}>
              {t("Refresh list")}
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {alvosParaLigar.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={progresso !== null}
                  onClick={() =>
                    setConfirmarLigarTodos({ alvos: alvosParaLigar, mostrarAvisoDeVolume: ligados === 0 })
                  }
                >
                  {busca === "" ? (
                    t("Turn on all")
                  ) : (
                    <>
                      {t("Turn on the")} {alvosParaLigar.length} {t("in the filter")}
                    </>
                  )}
                </Button>
              )}
              {ligados >= 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={progresso !== null}
                  onClick={() => setConfirmarDesligarTodos(true)}
                >
                  {t("Turn off all")}
                </Button>
              )}
            </div>
          </div>

          {grupos && (
            <p className="text-sm text-muted-foreground">
              {ligados} {t("of")} {total} {t("enabled")}
            </p>
          )}

          {progresso && (
            <p className="text-xs text-muted-foreground" role="status">
              {progresso.acao === "ligar" ? t("Turning on") : t("Turning off")} {progresso.atual}{" "}
              {t("of")} {progresso.total}
            </p>
          )}

          {erro && (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          )}

          {pendente && (
            <div role="alertdialog" className="rounded-md border p-3 text-sm">
              <p>{t(AVISO_DE_VOLUME)}</p>
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    const g = pendente;
                    setPendente(null);
                    void gravar(g, true);
                  }}
                >
                  {t("Turn on anyway")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setPendente(null)}>
                  {t("Cancel")}
                </Button>
              </div>
            </div>
          )}

          {confirmarDesligarTodos && (
            <div role="alertdialog" className="rounded-md border p-3 text-sm">
              <p>{t(AVISO_DE_DESLIGAR_TODOS)}</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => void desligarTodos()}>
                  {t("Turn off all anyway")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setConfirmarDesligarTodos(false)}>
                  {t("Cancel")}
                </Button>
              </div>
            </div>
          )}

          {confirmarLigarTodos && (
            <div role="alertdialog" className="rounded-md border p-3 text-sm">
              <p>
                {confirmarLigarTodos.alvos.length} {t("groups will turn on and appear in the chat.")}
              </p>
              <p>{t(AVISO_DE_FAMILIA_AO_LIGAR_TODOS)}</p>
              {confirmarLigarTodos.mostrarAvisoDeVolume && <p>{t(AVISO_DE_VOLUME)}</p>}
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => void ligarTodos(confirmarLigarTodos.alvos)}>
                  {t("Turn on all anyway")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setConfirmarLigarTodos(null)}>
                  {t("Cancel")}
                </Button>
              </div>
            </div>
          )}

          {grupos && grupos.length > 0 && (
            <Input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder={t("Search group")}
              aria-label={t("Search group")}
            />
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul className="space-y-2">
            {filtrados.map((g) => (
              <li key={g.chatId} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-sm">{g.subject ?? t("Unnamed group")}</span>
                    {!g.presente && (
                      <p className="text-xs text-muted-foreground">
                        {t("The number left this group. Turn off the toggle if you don't need it anymore.")}
                      </p>
                    )}
                  </div>
                  <Switch
                    aria-label={g.subject ?? t("Unnamed group")}
                    checked={g.enabled}
                    disabled={salvando === g.chatId || progresso !== null}
                    onCheckedChange={(v) => alternar(g, v)}
                  />
                </div>
                {/* #2729 — a segunda chave, a da IA, só em grupo LIGADO: fora
                    da fila não há mensagem nossa na inbox, logo não há nada
                    para a IA responder — uma chave que não liga nada seria
                    mentira na tela (e o servidor recusa com 409
                    `grupo_desligado`). O texto fica ao lado para as duas
                    chaves da linha não parecerem uma só. */}
                {g.enabled && (
                  <div className="flex items-center gap-2 pl-1">
                    <Switch
                      aria-label={t("Allow the AI to reply in this group")}
                      checked={g.iaResponde === true}
                      disabled={salvando === g.chatId || progresso !== null}
                      onCheckedChange={(v) => void alternarIa(g, v)}
                    />
                    <span className="text-xs text-muted-foreground">
                      {t("Allow the AI to reply in this group")}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {grupos?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t("This number isn't in any group.")}
            </p>
          )}
          {grupos && grupos.length > 0 && filtrados.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("No group found")}</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

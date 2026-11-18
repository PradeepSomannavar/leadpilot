"use client";
/**
 * O formulário da tela de distribuição de atendimento (issue #144).
 *
 * A cópia é a parte que importa aqui, não o layout: quem instala este produto
 * numa VPS não sabe o que é "round robin" nem "visibility mode". Cada opção diz
 * o que ACONTECE com o cliente e com o atendente, e cada modo tem a sua
 * consequência escrita — inclusive a ruim.
 */
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import type { VisibilityMode } from "@/lib/auth/types";
import {
  PRAZO_MAX_MINUTOS,
  PRAZO_MAX_MINUTOS_DEVOLUCAO,
  PRAZO_MIN_MINUTOS,
} from "@/lib/escalacao/devolucao-automatica";
import { PRAZO_PADRAO_DO_SILENCIO_MINUTOS } from "@/lib/escalacao/atendimento-manual";
import { ROUTING_MODES, VISIBILITY_MODES, type RoutingMode } from "@/lib/schemas/routing";
import { useT } from "@/hooks/i18n/useT";

export interface AtendimentoConfig {
  mode: RoutingMode;
  max_retries: number;
  backoff_seconds: number;
  visibility_mode: VisibilityMode;
  /** `null` = nunca devolve sozinho (o padrão do produto). */
  handoff_return_after_minutes: number | null;
  /** "A conversa fica com quem atendeu" — desligado é o padrão do produto. */
  conversation_stays_with_attendant: boolean;
  /** Minutos de silêncio da IA após resposta pelo celular. `null` = o padrão de 60. */
  manual_reply_silence_minutes: number | null;
}

/**
 * A cópia dos modos de distribuição. Exportada porque a tela por número
 * (`_channels-form.tsx`, issue #2331) precisa dos MESMOS rótulos: o modo do
 * número é o mesmo conjunto, e o dono do negócio tem que ler a mesma frase nos
 * dois lugares.
 */
export const MODO_COPY: Record<RoutingMode, { titulo: string; corpo: string }> = {
  manual: {
    titulo: "Everyone picks what they want",
    corpo:
      "Every new client lands in an open queue and the first agent to click takes it. Simple, and it's where arguments about who cut the line start.",
  },
  round_robin: {
    titulo: "Automatic rotation among agents",
    corpo:
      "Client 1 goes to agent A, client 2 to B, and once the list ends it goes back to the first. Whoever receives is always the one who's gone longest without receiving — among those who are available and within their hours. No one chooses, so no one cuts the line.",
  },
  load: {
    titulo: "Goes to whoever has the fewest conversations on hand",
    corpo:
      "Each new client goes to whoever has the FEWEST open conversations. On a tie, rotation applies — whoever has gone longest without receiving one gets it. Among those who are available and within working hours, as in the other modes. This is the mode for large teams, where leaving one person with everything and another idle is costly.",
  },
};

/**
 * O TEXTO DIZ O QUE O MODO ESCONDE **E** O QUE ELE NÃO ESCONDE (issue #4381).
 *
 * Medido no banco (baseline + RLS) com o papel `agent`, uma organização por
 * modo, quatro linhas por tabela:
 *
 *   · `all`                   — vê conversa, negócio, contato e tarefa de todos;
 *   · `own_and_unassigned`    — conversas e negócios PRÓPRIOS + os sem dono; os
 *                               do colega ficam fora;
 *   · `own`                   — só conversas e negócios próprios, nem a fila;
 *   · `contacts` nos três     — a leitura é por ORGANIZAÇÃO
 *                               (`tenant_isolation_contacts_read`), então a
 *                               lista inteira continua visível, inclusive a do
 *                               cliente que está na carteira de um colega;
 *   · agenda e tarefas        — eixo PRÓPRIO (opção "Atendentes podem mexer na
 *                               agenda dos colegas", ligada por padrão): no
 *                               padrão o atendente continua vendo as da equipe
 *                               nos três modos. Por isso o texto abaixo fala de
 *                               conversas e negócios, e não promete recorte em
 *                               agenda/tarefas.
 *
 * Era a linha de `contacts` que faltava: o texto antigo prometia "vê apenas o que
 * foi direcionado a ele" sem ressalva, e quem lia concluía que ver Contatos era
 * falha de permissão. Esconder contatos por RLS é decisão de produto (issue
 * #4381, saída 2), não deste texto.
 */
const VISIBILIDADE_COPY: Record<VisibilityMode, { titulo: string; corpo: string }> = {
  all: {
    titulo: "Everyone sees everything",
    corpo:
      "Any agent can open the conversation and the deal of any colleague. Contacts, companies and people remain visible to the whole company.",
  },
  own_and_unassigned: {
    titulo: "Their own, plus the ones that don't have an owner yet",
    corpo:
      "The agent sees their own portfolio and the queue of whoever just arrived — conversations and deals without an owner. What already belongs to a colleague stays out. Contacts, companies and people remain visible to the whole company, including those of customers who are with a colleague.",
  },
  own: {
    titulo: "Only their own",
    corpo:
      "The agent sees only the conversations and deals routed to them — not even the queue. Contacts, companies and people remain visible to the whole company: the Contacts list is not narrowed by this mode. Combine with rotation: without someone distributing, no one receives anything and the screens stay empty.",
  },
  own_and_sector: {
    titulo: "Yours and your department's",
    corpo:
      "The agent sees their own portfolio and the conversations in their department, including those with a colleague in the same department — this mode covers vacations and absences. Conversations from other departments stay out of their reach.",
  },
};

function Escolha({
  nome,
  valor,
  atual,
  titulo,
  corpo,
  onPick,
  disabled,
}: {
  nome: string;
  valor: string;
  atual: string;
  titulo: string;
  corpo: string;
  onPick: (v: string) => void;
  disabled: boolean;
}) {
  const marcado = atual === valor;
  return (
    <label
      data-testid={`opcao-${nome}-${valor}`}
      data-marcada={marcado ? "sim" : "nao"}
      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
        marcado ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40"
      }`}
    >
      <input
        type="radio"
        name={nome}
        value={valor}
        checked={marcado}
        onChange={() => onPick(valor)}
        disabled={disabled}
        className="mt-1 h-4 w-4 shrink-0 accent-primary"
        aria-label={titulo}
      />
      <span className="space-y-1">
        <span className="block text-sm font-medium">{titulo}</span>
        <span className="block text-xs text-muted-foreground">{corpo}</span>
      </span>
    </label>
  );
}

export function AtendimentoForm({
  initial,
  setoresLigado = false,
}: {
  initial: AtendimentoConfig;
  /** Módulo opcional `setores` (doc 213): desligado, o modo do setor não é oferecido. */
  setoresLigado?: boolean;
}) {
  const t = useT();
  const [form, setForm] = useState<AtendimentoConfig>(initial);
  const [salvo, setSalvo] = useState<AtendimentoConfig>(initial);
  const [isPending, startTransition] = useTransition();

  const sujo = JSON.stringify(form) !== JSON.stringify(salvo);

  /**
   * O aviso que evita o pior par de escolhas. Não é decoração: "só os seus" com
   * distribuição manual significa que ninguém enxerga a fila para pegar, então
   * nada é atendido — e a tela de todo mundo fica vazia sem explicação.
   */
  const combinacaoMorta = form.visibility_mode === "own" && form.mode === "manual";

  const devolveSozinho = form.handoff_return_after_minutes !== null;

  function salvar(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      try {
        await apiClient.patch("/api/v1/settings/routing", form);
        setSalvo(form);
        toast.success(t("Support distribution saved."));
      } catch (err) {
        toast.error(err instanceof Error ? t(err.message) : t("Couldn't save."));
      }
    });
  }

  return (
    <form onSubmit={salvar} className="flex max-w-3xl flex-col gap-6" data-testid="form-atendimento">
      <Card className="space-y-4 p-4">
        <div>
          <h2 className="text-sm font-semibold">{t("Who receives the new client")}</h2>
          <p className="text-xs text-muted-foreground">
            {t("Applies to conversations that arrive without an owner.")}
          </p>
        </div>
        <div className="space-y-2">
          {ROUTING_MODES.map((m) => (
            <Escolha
              key={m}
              nome="modo"
              valor={m}
              atual={form.mode}
              titulo={t(MODO_COPY[m].titulo)}
              corpo={t(MODO_COPY[m].corpo)}
              disabled={isPending}
              onPick={(v) => setForm((f) => ({ ...f, mode: v as RoutingMode }))}
            />
          ))}
        </div>

        {form.mode !== "manual" ? (
          <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="max_retries">{t("Attempts before giving up")}</Label>
              <Input
                id="max_retries"
                type="number"
                min={0}
                max={20}
                value={form.max_retries}
                disabled={isPending}
                onChange={(e) =>
                  setForm((f) => ({ ...f, max_retries: Number(e.target.value) }))
                }
              />
              <p className="text-xs text-muted-foreground">
                {t(
                  "When no one is available, the system tries again later. Once it runs out of attempts, the conversation stays in the queue waiting for someone.",
                )}
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="backoff_seconds">
                {t("Wait between attempts (seconds)")}
              </Label>
              <Input
                id="backoff_seconds"
                type="number"
                min={1}
                max={3600}
                value={form.backoff_seconds}
                disabled={isPending}
                onChange={(e) =>
                  setForm((f) => ({ ...f, backoff_seconds: Number(e.target.value) }))
                }
              />
            </div>
          </div>
        ) : null}
      </Card>

      <Card className="space-y-4 p-4">
        <div>
          <h2 className="text-sm font-semibold">{t("What each agent sees")}</h2>
          <p className="text-xs text-muted-foreground">
            {t("Restricts only who has the role")} <strong>{t("Agent")}</strong>.{" "}
            {t("Manager and admin still see the whole operation.")}
          </p>
        </div>
        <div className="space-y-2">
          {VISIBILITY_MODES.filter(
            (v) => v !== "own_and_sector" || setoresLigado || initial.visibility_mode === v,
          ).map((v) => (
            <Escolha
              key={v}
              nome="visibilidade"
              valor={v}
              atual={form.visibility_mode}
              titulo={t(VISIBILIDADE_COPY[v].titulo)}
              corpo={t(VISIBILIDADE_COPY[v].corpo)}
              disabled={isPending}
              onPick={(x) => setForm((f) => ({ ...f, visibility_mode: x as VisibilityMode }))}
            />
          ))}
        </div>

        {form.visibility_mode === "own_and_sector" ? (
          <p
            data-testid="aviso-modo-do-setor"
            className="rounded-md border border-border bg-muted/40 p-3 text-xs"
          >
            {t(
              "This mode uses the support departments: anyone who isn't in a department sees only their own conversations. In the pipeline, deals stay limited to their own.",
            )}
          </p>
        ) : null}

        {combinacaoMorta ? (
          <p
            data-testid="aviso-combinacao-morta"
            className="rounded-md border border-amber-500/40 bg-amber-50/60 p-3 text-xs dark:bg-amber-900/10"
          >
            {t("With")} <strong>&ldquo;{t("only their own")}&rdquo;</strong>{" "}
            {t(
              "and manual distribution, no one sees the queue to pick from — and no client gets helped. Turn on rotation so someone receives them.",
            )}
          </p>
        ) : null}
      </Card>

      <Card className="space-y-4 p-4" data-testid="devolucao-ao-agente">
        <div>
          <h2 className="text-sm font-semibold">{t("When the person disappears, does the AI take back over?")}</h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "When someone takes over a conversation, the AI agent stops responding in it until it's handed back. If no one hands it back, a client who writes again gets no response.",
            )}
          </p>
        </div>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            data-testid="devolver-sozinho"
            checked={devolveSozinho}
            disabled={isPending}
            onChange={(e) =>
              setForm((f) => ({ ...f, handoff_return_after_minutes: e.target.checked ? 60 : null }))
            }
            className="mt-1 h-4 w-4 shrink-0 accent-primary"
          />
          <span className="space-y-1">
            <span className="block text-sm font-medium">
              {t("Hand back to the agent automatically after a period without a reply from the team")}
            </span>
            <span className="block text-xs text-muted-foreground">
              {t(
                "The time counts from the last sign of a person in the conversation: taking over, replying from the screen, or from the phone. It only hands back where there's a published agent. If turned off, the usual rule applies: the AI only comes back when someone clicks Hand back.",
              )}
            </span>
          </span>
        </label>
        {devolveSozinho ? (
          <div className="max-w-xs space-y-1 border-t pt-4">
            <Label htmlFor="handoff_return_after_minutes">{t("Minutes without a reply from the team")}</Label>
            <Input
              id="handoff_return_after_minutes"
              type="number"
              min={PRAZO_MIN_MINUTOS}
              // Teto LARGO (#3313), e só deste campo: o silêncio do celular logo
              // abaixo continua com o teto de 24 h.
              max={PRAZO_MAX_MINUTOS_DEVOLUCAO}
              value={form.handoff_return_after_minutes ?? 60}
              disabled={isPending}
              onChange={(e) =>
                setForm((f) => ({ ...f, handoff_return_after_minutes: Number(e.target.value) }))
              }
            />
            <p className="text-xs text-muted-foreground">
              {t(
                "From 5 minutes to 30 days. A supplier quote takes days — 5,000 minutes is three and a half days. Sixty minutes is the order of magnitude of a human support interaction.",
              )}
            </p>
          </div>
        ) : null}
      </Card>

      <Card className="space-y-4 p-4" data-testid="silencio-apos-resposta-pelo-celular">
        <div>
          <h2 className="text-sm font-semibold">
            {t("When someone replies from their phone, how long does the AI wait?")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "When someone on the team replies to the client directly from their phone, outside the system, the AI agent stays quiet in that conversation for this long. Each new reply from the phone restarts the count.",
            )}
          </p>
        </div>
        <div className="max-w-xs space-y-1">
          <Label htmlFor="manual_reply_silence_minutes">
            {t("Minutes of AI silence after a reply from the phone")}
          </Label>
          <Input
            id="manual_reply_silence_minutes"
            type="number"
            min={PRAZO_MIN_MINUTOS}
            max={PRAZO_MAX_MINUTOS}
            value={form.manual_reply_silence_minutes ?? PRAZO_PADRAO_DO_SILENCIO_MINUTOS}
            disabled={isPending}
            onChange={(e) =>
              setForm((f) => ({ ...f, manual_reply_silence_minutes: Number(e.target.value) }))
            }
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "Between 5 minutes and 24 hours. The default is 60. Teams that handle conversations from their phone all day usually prefer a short window, such as 15, so the AI resumes replying between one conversation and the next.",
            )}
          </p>
        </div>
      </Card>

      <Card className="space-y-4 p-4" data-testid="conversa-fica-com-quem-atendeu">
        <div>
          <h2 className="text-sm font-semibold">
            {t("When someone replies, does the conversation stay with that person?")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "If turned off, the usual rule applies: replying from the screen silences the AI for a few minutes, and a closed conversation that gets a new message goes back to the queue.",
            )}
          </p>
        </div>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            data-testid="fica-com-quem-atendeu"
            checked={form.conversation_stays_with_attendant}
            disabled={isPending}
            onChange={(e) =>
              setForm((f) => ({ ...f, conversation_stays_with_attendant: e.target.checked }))
            }
            className="mt-1 h-4 w-4 shrink-0 accent-primary"
          />
          <span className="space-y-1">
            <span className="block text-sm font-medium">{t("The conversation stays with whoever handled it")}</span>
            <span className="block text-xs text-muted-foreground">
              {t(
                "Replying from the Inbox in a conversation without an owner takes it over, and the AI stays silent until someone hands it back. When the client writes in a closed conversation, it goes straight back to the last agent, without going through distribution, if they're still part of the team.",
              )}
            </span>
          </span>
        </label>
      </Card>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending || !sujo}>
          {isPending ? t("Saving…") : t("Save")}
        </Button>
        {sujo ? (
          <span className="text-xs text-muted-foreground">
            {t("There are unsaved changes.")}
          </span>
        ) : null}
      </div>
    </form>
  );
}

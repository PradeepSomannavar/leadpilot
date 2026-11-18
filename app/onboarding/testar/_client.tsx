"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { marcarTesteFeito, pularTeste } from "@/app/actions/onboarding/marcarTeste";

interface Props {
  nome: string | null;
  agenteId: string | null;
  versaoId: string | null;
}

/** O que o ensaio devolveu — ou por que ele não aconteceu. */
type Desfecho =
  | { tipo: "resposta"; texto: string }
  | { tipo: "erro"; mensagem: string };

const EXEMPLO = "Hi! Are you open today? I'd like to know the price.";

export function TestarClient({ nome, agenteId, versaoId }: Props) {
  const t = useT();
  const [mensagem, setMensagem] = useState(EXEMPLO);
  const [desfecho, setDesfecho] = useState<Desfecho | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [pending, startTransition] = useTransition();

  const funcionario = nome ?? t("your employee");

  // Três estados possíveis, e nenhum deles pode virar uma tela vazia: sem
  // agente (a pessoa pulou o treinamento), agente em rascunho (não tem versão
  // publicada, então não há o que executar), e o caso normal.
  const semAgente = !agenteId;
  const rascunho = Boolean(agenteId) && !versaoId;

  async function ensaiar() {
    if (!agenteId || !versaoId) return;
    setCarregando(true);
    setDesfecho(null);
    try {
      const res = await fetch(`/api/v1/ai/agents/${agenteId}/versions/${versaoId}/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sample_message: mensagem }),
      });
      const json = (await res.json()) as {
        data?: { final_text?: string; status?: string; error_code?: string; error_message?: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        // A causa crua importa: quem instalou numa VPS é quem vai consertar, e
        // "não foi possível testar" não diz se falta chave, saldo ou modelo.
        setDesfecho({
          tipo: "erro",
          mensagem: json.error?.message ?? `${t("The rehearsal failed")} (HTTP ${res.status}).`,
        });
        return;
      }
      // O ensaio responde 200 mesmo quando o turno FALHA — o resultado traz o
      // status. Ler só o texto e concluir "executou e não devolveu nada" foi o
      // que a tela fez no primeiro percurso real, enquanto a causa verdadeira
      // era outra: a versão não tinha credencial. Mentir sobre a causa manda a
      // pessoa procurar no lugar errado.
      //
      // #2686 — a rota devolve `ok` no payload quando há candidato e nenhuma
      // mídia pendente (vocabulário de `llm_calls`), e grava `completed` só na
      // linha de `ai_agent_runs`. Comparar com `completed` sozinho fazia a tela
      // chamar de erro um turno que respondeu: "Ele não conseguiu responder —
      // motivo: o ensaio terminou como 'ok'". Os dois vocabulários são legítimos
      // no lugar deles; quem lê aqui tem de aceitar os dois como sucesso.
      const d = json.data;
      if (d?.status && !["completed", "ok"].includes(d.status)) {
        setDesfecho({
          tipo: "erro",
          mensagem: d.error_message ?? d.error_code ?? `${t("the rehearsal ended as")} "${d.status}"`,
        });
        return;
      }
      const texto = d?.final_text?.trim();
      setDesfecho(
        texto
          ? { tipo: "resposta", texto }
          : { tipo: "erro", mensagem: t("It ran, but didn't return any text.") },
      );
    } catch (err) {
      setDesfecho({ tipo: "erro", mensagem: err instanceof Error ? err.message : String(err) });
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div className="space-y-4">
      {semAgente && (
        <div className="rounded-lg border bg-background p-6" role="status">
          <p className="text-sm font-medium">{t("You haven't set up your employee yet.")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "With no one trained, there's nothing to test. You can go back to the previous step now or do this later, in AI › Agents.",
            )}
          </p>
        </div>
      )}

      {rascunho && (
        <div className="rounded-lg border bg-background p-6" role="status">
          <p className="text-sm font-medium">
            {funcionario} {t("is set as")} <strong>{t("draft")}</strong> — {t("hasn't gone live yet.")}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "A draft doesn't reply to messages, so there's nothing to rehearse. The previous step explained what's missing; you can fix it later in AI › Agents.",
            )}
          </p>
        </div>
      )}

      {!semAgente && !rascunho && (
        <div className="space-y-4 rounded-lg border bg-background p-6">
          <div className="space-y-2">
            <Label htmlFor="mensagem">{t("Write as if you were a client")}</Label>
            <Textarea
              id="mensagem"
              value={mensagem}
              onChange={(e) => setMensagem(e.target.value)}
              rows={3}
              maxLength={4000}
            />
          </div>
          <div className="flex sm:justify-end">
            <Button
              type="button"
              onClick={ensaiar}
              disabled={carregando || mensagem.trim() === ""}
              className="w-full sm:w-auto"
            >
              {carregando ? t("It's thinking...") : t("Send message")}
            </Button>
          </div>

          {desfecho?.tipo === "resposta" && (
            <div className="space-y-2 rounded-md border bg-muted/40 p-4">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">
                {funcionario} {t("replied")}
              </p>
              <p className="whitespace-pre-wrap text-sm">{desfecho.texto}</p>
              <p className="text-xs text-muted-foreground">
                {t("This conversation wasn't sent to anyone and doesn't show up in your inbox.")}
              </p>
            </div>
          )}

          {desfecho?.tipo === "erro" && (
            <div
              role="alert"
              className="space-y-2 rounded-md border border-amber-300/60 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-950/20"
            >
              <p className="text-sm font-medium">
                {t(
                  "It couldn't reply — and it's better to find that out now than with a real client.",
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("Reason:")} <code className="break-all">{desfecho.mensagem}</code>
              </p>
              <p className="text-sm">
                {t(
                  "The most common causes are the AI provider's key having no balance or the model being unavailable. You can check this in",
                )}{" "}
                <strong>{t("AI › Credentials")}</strong>{" "}
                {t("and continue right from here — what you set up is saved.")}
              </p>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() => startTransition(() => void pularTeste())}
        >
          {t("Skip")}
        </Button>
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              // `respondeu` guarda a diferença entre "vi funcionando" e "passei
              // por aqui" — é o que o resumo final usa para não dizer que está
              // tudo certo quando ninguém viu nada.
              //
              // A action redireciona no servidor (o `redirect` do Next lança),
              // então só chega aqui quem falhou antes disso.
              try {
                await marcarTesteFeito(desfecho?.tipo === "resposta");
              } catch (err) {
                if (err instanceof Error && err.message.startsWith("NEXT_REDIRECT")) throw err;
                toast.error(t("Couldn't save this step."));
              }
            })
          }
        >
          {t("Continue")}
        </Button>
      </div>
    </div>
  );
}

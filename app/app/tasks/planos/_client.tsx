"use client";
/**
 * TAREFAS › PLANOS — onde o plano nasce, cresce e morre (#1752).
 *
 * ═══ Por que esta tela existe ═══
 *
 * Sem ela, gravar um plano exigia editar `organizations.settings.task_plans`
 * à mão no banco: o motor já lia, mas ninguém numa VPS conseguia CADASTRAR.
 * A tela só fala com a rota `settings/task-plans`, que valida com o mesmo
 * `planosSchema` do motor — o que aparece aqui é exatamente o que
 * `apply_task_plan` vai aplicar, e o que não passa daqui jamais chega ao
 * settings.
 *
 * ═══ O que ela NÃO faz ═══
 *
 * Não aplica o plano a negócio nenhum: aplicar é ação de regra (ou do card do
 * lead, quando ele existir). Aqui se monta a sequência; quem dispara é quem
 * decide o momento — misturar os dois ensinaria o operador a aplicar plano na
 * mão e a confiar na marca de idempotência só metade das vezes.
 */
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { randomId } from "@/lib/random-id";
import { ArrowBendUpLeft } from "@/lib/ui/icons";
import { LIMITES_DO_PLANO } from "@/lib/tarefas/limites-do-plano";
import type { PassoDePlano, PlanoDeTarefas } from "@/lib/tarefas/plano";
import { explicarRecusaDoPlano, frasePrazoDoPasso } from "@/lib/tarefas/recusa-do-plano";
import { PRIORIDADES_DA_TAREFA, type PrioridadeDaTarefa } from "@/lib/tarefas/tipos";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

const CHAVE_DA_CONSULTA = ["settings", "task-plans"] as const;

function rotuloDaPrioridade(t: (s: string) => string, p: string): string {
  if (p === "low") return t("Low");
  if (p === "high") return t("High");
  if (p === "urgent") return t("Urgent");
  return t("Medium");
}

function novoPlano(): PlanoDeTarefas {
  return { id: randomId(), nome: "", descricao: null, passos: [novoPasso()] };
}

function novoPasso(): PassoDePlano {
  return {
    ordem: 1,
    titulo: "",
    descricao: null,
    vence_em_dias: 1,
    prioridade: "medium",
    atribuir_a: "dono_do_lead",
  };
}

export function PlanosDeTarefa() {
  const t = useT();
  const qc = useQueryClient();
  const [rascunho, setRascunho] = useState<PlanoDeTarefas | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const q = useQuery({
    queryKey: CHAVE_DA_CONSULTA,
    queryFn: async () =>
      (await apiClient.get<{ data: { planos: PlanoDeTarefas[] } }>(
        "/api/v1/settings/task-plans",
      )).data,
  });

  const salvar = useMutation({
    mutationFn: async (planos: PlanoDeTarefas[]) =>
      (
        await apiClient.patch<{ data: { planos: PlanoDeTarefas[] } }>(
          "/api/v1/settings/task-plans",
          { planos },
        )
      ).data,
    onSuccess: () => {
      // Fechar aqui e não em `guardar`: a mutação é assíncrona, e ler
      // `isError` logo após `mutate()` mediria o estado do turno ANTERIOR.
      setErro(null);
      setRascunho(null);
      void qc.invalidateQueries({ queryKey: CHAVE_DA_CONSULTA });
    },
    // O 422 diz QUAL campo passou do teto; "Dados inválidos." sozinho não
    // deixava a pessoa saber o que corrigir.
    onError: (e: Error) =>
      setErro((e instanceof ApiError ? explicarRecusaDoPlano(e.details, t) : null) ?? e.message),
  });

  // O PATCH substitui a lista INTEIRA. Sem a lista lida (carregando ou com erro),
  // `[]` fingiria "não há planos" e salvar apagaria os que existem: tudo que
  // grava fica desativado até `q.data` chegar.
  const listaLida = q.data !== undefined;
  const planos = q.data?.planos ?? [];

  function guardar() {
    if (!rascunho || !listaLida) return;
    const nome = rascunho.nome.trim();
    if (!nome) {
      setErro(t("Give the plan a name."));
      return;
    }
    if (rascunho.passos.length === 0) {
      setErro(t("The plan needs at least one step."));
      return;
    }
    if (rascunho.passos.some((p) => !p.titulo.trim())) {
      setErro(t("Write the title of every step."));
      return;
    }
    const prazoTorto = rascunho.passos.findIndex(
      (p) =>
        !Number.isInteger(p.vence_em_dias) ||
        p.vence_em_dias < 0 ||
        p.vence_em_dias > LIMITES_DO_PLANO.venceEmDias,
    );
    if (prazoTorto >= 0) {
      setErro(frasePrazoDoPasso(t, prazoTorto + 1));
      return;
    }
    const pronto: PlanoDeTarefas = {
      ...rascunho,
      nome,
      descricao: rascunho.descricao?.trim() ? rascunho.descricao.trim() : null,
      passos: rascunho.passos.map((p, i) => ({ ...p, ordem: i + 1 })),
    };
    const outraVez = planos.some((p) => p.id === pronto.id);
    salvar.mutate(outraVez ? planos.map((p) => (p.id === pronto.id ? pronto : p)) : [...planos, pronto]);
  }

  function excluir(plano: PlanoDeTarefas) {
    if (!listaLida) return;
    salvar.mutate(planos.filter((p) => p.id !== plano.id));
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <div>
        <Link
          href="/app/tasks"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-text"
        >
          <ArrowBendUpLeft size={14} aria-hidden />
          {t("Tasks")}
        </Link>
      </div>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Task plans")}</h1>
          <p className="text-sm text-muted-foreground">
            {t(
              "Build the sequence once; the Apply a task plan action applies the plan to the deal.",
            )}
          </p>
        </div>
        <Button
          type="button"
          disabled={!listaLida}
          onClick={() => {
            setErro(null);
            setRascunho(novoPlano());
          }}
        >
          {t("New plan")}
        </Button>
      </header>

      {erro ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
          {erro}
        </p>
      ) : null}

      {rascunho ? (
        <Editor
          plano={rascunho}
          onChange={setRascunho}
          onCancelar={() => {
            setRascunho(null);
            setErro(null);
          }}
          onGuardar={guardar}
          ocupado={salvar.isPending || !listaLida}
        />
      ) : null}

      {q.isLoading ? <Skeleton className="h-40 w-full" /> : null}

      {q.isError && !listaLida ? (
        <Card role="alert" className="space-y-2 p-4 text-sm">
          <p>
            {t(
              "Couldn't load the plans. So existing plans aren't erased, creating and saving stay disabled until the list loads.",
            )}
          </p>
          <Button type="button" variant="outline" onClick={() => void q.refetch()}>
            {t("Try again")}
          </Button>
        </Card>
      ) : null}

      {listaLida && planos.length === 0 && !rascunho ? (
        <Card className="p-4 text-sm text-muted-foreground">
          {t("No plans registered yet.")}
        </Card>
      ) : null}

      {planos.map((plano) => (
        <Card key={plano.id} className="space-y-2 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate font-medium">{plano.nome}</h2>
              {plano.descricao ? (
                <p className="break-words text-sm text-muted-foreground">{plano.descricao}</p>
              ) : null}
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setErro(null);
                  setRascunho({ ...plano, descricao: plano.descricao, passos: plano.passos.map((p) => ({ ...p })) });
                }}
              >
                {t("Edit")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => excluir(plano)}>
                {t("Delete")}
              </Button>
            </div>
          </div>
          <ol className="space-y-1 text-sm text-muted-foreground">
            {plano.passos.map((passo) => (
              <li key={passo.ordem}>
                {passo.ordem}. {passo.titulo} — {t("Due in (days)")} {passo.vence_em_dias}
              </li>
            ))}
          </ol>
        </Card>
      ))}
    </div>
  );
}

function Editor({
  plano,
  onChange,
  onCancelar,
  onGuardar,
  ocupado,
}: {
  plano: PlanoDeTarefas;
  onChange: (p: PlanoDeTarefas) => void;
  onCancelar: () => void;
  onGuardar: () => void;
  ocupado: boolean;
}) {
  const t = useT();
  const { data: members } = useAssignableMembers(true);

  function mudarPasso(indice: number, campo: Partial<PassoDePlano>) {
    onChange({
      ...plano,
      passos: plano.passos.map((p, i) => (i === indice ? { ...p, ...campo } : p)),
    });
  }

  return (
    <Card className="space-y-4 p-4">
      <div className="space-y-1">
        <Label htmlFor="plano-nome">{t("Plan name")}</Label>
        <Input
          id="plano-nome"
          value={plano.nome}
          onChange={(e) => onChange({ ...plano, nome: e.target.value })}
          placeholder={t("Sent proposal")}
          maxLength={LIMITES_DO_PLANO.nome}
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor="plano-descricao">{t("Description (optional)")}</Label>
        <Textarea
          id="plano-descricao"
          value={plano.descricao ?? ""}
          onChange={(e) => onChange({ ...plano, descricao: e.target.value })}
          maxLength={LIMITES_DO_PLANO.descricao}
          aria-describedby="plano-descricao-contador"
        />
        <p id="plano-descricao-contador" className="text-right text-xs text-muted-foreground">
          {(plano.descricao ?? "").length}/{LIMITES_DO_PLANO.descricao}
        </p>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-medium">{t("Plan steps")}</h3>
        {plano.passos.map((passo, indice) => (
          <div key={indice} className="space-y-2 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                {t("Step")} {indice + 1}
              </span>
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  onChange({ ...plano, passos: plano.passos.filter((_, i) => i !== indice) })
                }
              >
                {t("Remove step")}
              </Button>
            </div>

            <div className="space-y-1">
              <Label htmlFor={`passo-titulo-${indice}`}>{t("Title")}</Label>
              <Input
                id={`passo-titulo-${indice}`}
                value={passo.titulo}
                onChange={(e) => mudarPasso(indice, { titulo: e.target.value })}
                placeholder={t("Call {{contact.name}} about {{lead.title}}")}
                maxLength={LIMITES_DO_PLANO.tituloDoPasso}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor={`passo-prazo-${indice}`}>{t("Due in (days)")}</Label>
                <Input
                  id={`passo-prazo-${indice}`}
                  type="number"
                  min={0}
                  max={LIMITES_DO_PLANO.venceEmDias}
                  step={1}
                  value={passo.vence_em_dias}
                  onChange={(e) => mudarPasso(indice, { vence_em_dias: Number(e.target.value) })}
                />
              </div>

              <div className="space-y-1">
                <Label>{t("Priority")}</Label>
                <Select
                  value={passo.prioridade}
                  onValueChange={(v) => mudarPasso(indice, { prioridade: v as PrioridadeDaTarefa })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={rotuloDaPrioridade(t, passo.prioridade)} />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORIDADES_DA_TAREFA.map((p) => (
                      <SelectItem key={p} value={p}>
                        {rotuloDaPrioridade(t, p)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label>{t("Assign to")}</Label>
                <Select
                  value={
                    typeof passo.atribuir_a === "object" ? passo.atribuir_a.usuario_id : "dono_do_lead"
                  }
                  onValueChange={(v) =>
                    mudarPasso(indice, {
                      atribuir_a: v === "dono_do_lead" ? "dono_do_lead" : { usuario_id: v },
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("Deal owner")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="dono_do_lead">{t("Deal owner")}</SelectItem>
                    {(members ?? []).map((m) => (
                      <SelectItem key={m.user_id} value={m.user_id}>
                        {rotuloDoMembro(m, t)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        ))}

        <Button
          type="button"
          variant="outline"
          disabled={plano.passos.length >= LIMITES_DO_PLANO.passos}
          onClick={() => onChange({ ...plano, passos: [...plano.passos, novoPasso()] })}
        >
          {t("Add step")}
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        {t(
          "What is saved here is what the rule editor offers in the Apply a task plan action.",
        )}
      </p>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancelar}>
          {t("Cancel")}
        </Button>
        <Button type="button" onClick={onGuardar} disabled={ocupado}>
          {ocupado ? t("Saving…") : t("Save plan")}
        </Button>
      </div>
    </Card>
  );
}

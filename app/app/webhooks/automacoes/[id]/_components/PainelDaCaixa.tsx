"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Trash } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { useCapacidadesLigadas } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { usePipelineStages, usePipelines, useWebhookSources } from "@/hooks/webhooks/useWebhookSources";
import { acoesQueFechamLaco, MENSAGEM_DO_LACO_DE_LEAD, TRIGGER_EVENTS } from "@/lib/schemas/webhooks";
import {
  CAMPOS_ALTERAVEIS_DO_NEGOCIO,
  CONDICOES_DO_CONTATO,
  contarCondicoes,
  OPERADORES_SEM_VALOR,
  operadorCabeNoCampo,
  rotuloDoCampoAlterado,
  valorPadraoDoCampo,
} from "@/lib/automation/conditions";
import { DIAS_MAX, DIAS_MIN, GATILHO_DE_DATA_DO_FUNIL } from "@/lib/automation/gatilho-de-data-do-funil";
import {
  DIRECOES_DO_SILENCIO,
  GATILHO_ETAPA_PARADA,
  GATILHO_SILENCIO,
  type DirecaoDoSilencio,
} from "@/lib/automation/gatilhos-de-tempo";
import {
  MAXIMO_DE_CONDICOES,
  type AcaoDaRegra,
  type DadosDasCondicoes,
  type DadosDoGatilho,
  type LinhaDeCondicao,
  type Percurso,
  type ProblemaDoDesenho,
  type TelaDoGatilho,
} from "@/lib/automation/desenho-da-regra";
import { camposDeDataDoNegocio } from "@/lib/leads/campos-do-funil";
import { ActionConfigForm, type ActionItem } from "@/app/app/webhooks/_components/ActionConfigForm";
import {
  ValorDaCondicaoDoContato,
  valorDaCondicaoNaTela,
} from "@/app/app/webhooks/_components/CondicaoDoContato";
import { CURATED_FIELDS, OP_LABELS, type CuratedField, type Op } from "@/app/app/webhooks/_components/RuleEditor";
import {
  ACTION_LABELS,
  TRIGGER_LABELS,
  gatilhoOferecido,
  type ActionType,
  type TriggerEvent,
} from "@/app/app/webhooks/_components/labels";

import { VISUAL_DAS_CONDICOES, VISUAL_DO_GATILHO, visualDaAcao, type VisualDaCaixa } from "./visual";

const QUALQUER_FONTE = "__qualquer_fonte__";
/** O formulário em gaveta vive na aba de automações — o "editar pelo formulário". */
const VOLTAR = "/app/webhooks?aba=automacoes";

function Cabecalho({ visual, titulo, etapa }: { visual: VisualDaCaixa; titulo: string; etapa?: string }) {
  const Icone = visual.icon;
  return (
    <div className="flex items-start gap-2">
      <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full", visual.chipClassName)}>
        <Icone size={16} aria-hidden />
      </span>
      <div className="min-w-0">
        {etapa ? <p className="text-xs font-medium uppercase tracking-wide text-text-muted">{etapa}</p> : null}
        <h2 className="text-base font-semibold text-text">{titulo}</h2>
      </div>
    </div>
  );
}

function Problemas({ lista }: { lista?: ProblemaDoDesenho[] }) {
  const t = useT();
  if (!lista || lista.length === 0) return null;
  return (
    <div role="alert" className="rounded-md border border-error/40 bg-error-bg p-3 text-sm text-error-fg">
      <p className="font-medium">{t("To save, fix:")}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {lista.map((p) => (
          <li key={p.mensagem}>{t(p.mensagem)}</li>
        ))}
      </ul>
    </div>
  );
}

/* ───────────────────────── gatilho ───────────────────────── */

export function PainelDoGatilho({
  dados,
  etapa,
  onEvento,
  onTela,
}: {
  dados: DadosDoGatilho;
  etapa?: string;
  onEvento: (evento: string) => void;
  onTela: (tela: TelaDoGatilho) => void;
}) {
  const t = useT();
  const capacidadesLigadas = useCapacidadesLigadas();
  const { data: funisRes } = usePipelines();
  const { data: fontesRes } = useWebhookSources();
  const funis = funisRes?.data ?? [];
  const fontes = fontesRes?.data ?? [];
  const evento = dados.evento;
  const tela = dados.tela;
  const camposDeData = camposDeDataDoNegocio(funis.find((p) => p.id === tela.data.pipeline_id)?.settings ?? null);
  const valorDaFonte = tela.fonte ?? QUALQUER_FONTE;

  return (
    <div className="space-y-4">
      <Cabecalho visual={VISUAL_DO_GATILHO} titulo={t("Trigger")} etapa={etapa} />
      <Problemas lista={dados.problemas} />
      <div className="space-y-1">
        <Label>{t("What triggers the automation")}</Label>
        <Select value={evento} onValueChange={onEvento}>
          <SelectTrigger aria-label={t("What triggers the automation")}>
            <SelectValue placeholder={t("Choose the trigger")} />
          </SelectTrigger>
          <SelectContent>
            {TRIGGER_EVENTS.filter((ev) => gatilhoOferecido(ev, capacidadesLigadas, evento)).map((ev) => (
              <SelectItem key={ev} value={ev}>
                {t(TRIGGER_LABELS[ev])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-text-muted">
          {t("Changing the trigger clears the conditions, as in the list editor: each trigger has its own fields.")}
        </p>
      </div>

      {evento === "lead.created" ? (
        <div className="space-y-1">
          <Label>{t("Form source")}</Label>
          <Select
            value={valorDaFonte}
            onValueChange={(v) => onTela({ ...tela, fonte: v === QUALQUER_FONTE ? null : v })}
          >
            <SelectTrigger aria-label={t("Form source")}>
              <SelectValue placeholder={t("Any source")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={QUALQUER_FONTE}>{t("Any source")}</SelectItem>
              {tela.fonte && !fontes.some((f) => f.id === tela.fonte) ? (
                <SelectItem value={tela.fonte}>{t("Source removed")}</SelectItem>
              ) : null}
              {fontes.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {f.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-text-muted">
            {t("Choose a source to limit this automation to one form. Any source keeps the general behavior.")}
          </p>
        </div>
      ) : null}

      {evento === GATILHO_DE_DATA_DO_FUNIL ? (
        <div className="space-y-3">
          <p className="text-sm text-text-muted">
            {t(
              "The alert goes out on the day N days remain until the date, once per deal. To alert AFTER the date, use a negative N — -60 confirms delivery 60 days after the wedding.",
            )}
          </p>
          <div className="space-y-1">
            <Label>{t("Pipeline for the field")}</Label>
            <Select
              value={tela.data.pipeline_id}
              onValueChange={(v) => onTela({ ...tela, data: { ...tela.data, pipeline_id: v, campo: "" } })}
            >
              <SelectTrigger aria-label={t("Pipeline for the field")}>
                <SelectValue placeholder={t("Choose the pipeline")} />
              </SelectTrigger>
              <SelectContent>
                {funis.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>{t("Date field")}</Label>
            <Select
              value={tela.data.campo}
              onValueChange={(v) => onTela({ ...tela, data: { ...tela.data, campo: v } })}
              disabled={camposDeData.length === 0}
            >
              <SelectTrigger aria-label={t("Date field")}>
                <SelectValue placeholder={t("Choose the field")} />
              </SelectTrigger>
              <SelectContent>
                {camposDeData.map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {tela.data.pipeline_id && camposDeData.length === 0 ? (
              <p className="text-xs text-text-muted">
                {t(
                  "This pipeline doesn't have a date field yet. Add one in Pipelines → Custom fields so you can choose it here.",
                )}
              </p>
            ) : null}
          </div>
          <div className="w-40 space-y-1">
            <Label htmlFor="designer-dias-da-data">{t("N days left")}</Label>
            <Input
              id="designer-dias-da-data"
              type="number"
              inputMode="numeric"
              min={DIAS_MIN}
              max={DIAS_MAX}
              value={tela.data.dias}
              onChange={(e) => onTela({ ...tela, data: { ...tela.data, dias: e.target.value } })}
            />
          </div>
        </div>
      ) : null}

      {evento === GATILHO_SILENCIO || evento === GATILHO_ETAPA_PARADA ? (
        <div className="space-y-3">
          <p className="text-sm text-text-muted">
            {evento === GATILHO_SILENCIO
              ? t(
                  "The reminder goes out once N days pass with no message in the chosen direction. When a new message arrives, the clock resets — and another N-day silence generates another reminder. Nothing is sent to the client.",
                )
              : t(
                  "The reminder goes out once the card has spent N days in the same stage. Changing the stage resets the clock. Nothing is sent to the client.",
                )}
          </p>
          <div className="w-40 space-y-1">
            <Label htmlFor="designer-dias-do-tempo">{t("After N days")}</Label>
            <Input
              id="designer-dias-do-tempo"
              type="number"
              inputMode="numeric"
              min={1}
              max={3650}
              value={tela.tempo.dias}
              onChange={(e) => onTela({ ...tela, tempo: { ...tela.tempo, dias: e.target.value } })}
            />
          </div>
          {evento === GATILHO_SILENCIO ? (
            <div className="space-y-1">
              <Label>{t("Silence of")}</Label>
              <Select
                value={tela.tempo.direcao}
                onValueChange={(v) => onTela({ ...tela, tempo: { ...tela.tempo, direcao: v as DirecaoDoSilencio } })}
              >
                <SelectTrigger aria-label={t("Silence of")}>
                  <SelectValue placeholder={t("Whose silence it is")} />
                </SelectTrigger>
                <SelectContent>
                  {DIRECOES_DO_SILENCIO.map((d) => (
                    <SelectItem key={d} value={d}>
                      {t(
                        d === "da_equipe"
                          ? "From the team (we didn't reply)"
                          : d === "do_cliente"
                            ? "From the customer (they didn't reply)"
                            : "From anyone",
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={tela.tempo.proteger_pela_agenda}
              onChange={(e) => onTela({ ...tela, tempo: { ...tela.tempo, proteger_pela_agenda: e.target.checked } })}
            />
            {t("Don't generate a reminder when the client has an appointment scheduled")}
          </label>
        </div>
      ) : null}

      {acoesQueFechamLaco(evento, [{ type: "assign_owner" }]).length > 0 ? (
        <p className="rounded-md border border-border bg-muted p-3 text-xs text-text-muted">{t(MENSAGEM_DO_LACO_DE_LEAD)}</p>
      ) : null}
    </div>
  );
}

/* ───────────────────────── condições ───────────────────────── */

export function PainelDasCondicoes({
  dados,
  evento,
  etapa,
  onLinhas,
}: {
  dados: DadosDasCondicoes;
  evento: string;
  etapa?: string;
  onLinhas: (linhas: LinhaDeCondicao[]) => void;
}) {
  const t = useT();
  const { data: funisRes } = usePipelines();
  const padrao = funisRes?.data?.find((p) => p.is_default) ?? funisRes?.data?.[0] ?? null;
  const { data: quadro } = usePipelineStages(padrao?.id ?? null);
  const etapas = quadro?.data?.stages ?? [];
  // As condições do contato (#3814) valem em qualquer gatilho: entram depois
  // das do evento, e não na tabela de cada um.
  const campos: CuratedField[] = evento
    ? [...(CURATED_FIELDS[evento as TriggerEvent] ?? []), ...CONDICOES_DO_CONTATO]
    : [];
  const linhas = dados.linhas;
  const grupoPreservado = dados.grupoPreservado;
  const mudar = (i: number, patch: Partial<LinhaDeCondicao>) =>
    onLinhas(linhas.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  /**
   * #2727 — o desenho NÃO edita a regra que não sabe representar.
   *
   * A caixa de condições é uma fila combinada por E. Quando a regra gravada
   * combina por "qualquer uma" (um grupo `{any}`), achatá-la aqui trocaria a
   * regra inteira: quem disparava para alguns passaria a disparar para todos.
   * Em vez de achar que o operador edita e gravar outra coisa, o painel MOSTRA o
   * grupo, explica e manda para o formulário — e o salvar do desenho grava o
   * grupo como está (`corpoDoDesenho`).
   */
  if (grupoPreservado) {
    return (
      <div className="space-y-4" data-testid="condicoes-preservadas">
        <Cabecalho visual={VISUAL_DAS_CONDICOES} titulo={t("Terms")} etapa={etapa} />
        <Problemas lista={dados.problemas} />
        <p role="note" className="rounded-md border border-border bg-muted p-3 text-sm text-text-muted">
          {t(
            "This automation combines the conditions by a group (any of them, or a group inside another). This canvas does not edit that group: it is saved as it is.",
          )}
        </p>
        <ul className="space-y-1 text-sm">
          {linhas.map((linha, i) => {
            // O mesmo rótulo do formulário e do cartão — nunca a chave técnica do campo.
            const curado = campos.find((c) => c.value === linha.field);
            const operador = t(curado?.lista && linha.op === "contains" ? "has the tag" : OP_LABELS[linha.op]);
            // Condição do contato: o jsonb guarda `sim|7|Manutenção`, e o que a
            // pessoa lê é `Sim · 7 dias · Manutenção`.
            const valor =
              curado?.kind === "sim_nao"
                ? valorDaCondicaoNaTela(linha.value, t)
                : linha.op === "campo_alterado"
                  ? t(rotuloDoCampoAlterado(linha.value))
                  : linha.value;
            return (
              <li key={i} className="rounded-md border border-border px-3 py-2 text-text" data-testid={`condicao-${i}`}>
                <span className="font-medium">{curado ? t(curado.label) : linha.field}</span>
                <span className="text-text-muted">
                  {` ${operador} ${OPERADORES_SEM_VALOR.has(linha.op) ? "" : valor}`.trimEnd()}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-text-muted">
          {`${contarCondicoes(grupoPreservado)} ${contarCondicoes(grupoPreservado) === 1 ? t("condition") : t("conditions")}`}
        </p>
        <Button asChild type="button" variant="secondary" size="sm">
          <Link href={VOLTAR}>{t("Edit in the form")}</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Cabecalho visual={VISUAL_DAS_CONDICOES} titulo={t("Terms")} etapa={etapa} />
      <Problemas lista={dados.problemas} />
      <p className="text-sm text-text-muted">
        {t("All conditions must match for the actions to run. If any doesn't match, nothing happens.")}
      </p>
      {!evento ? (
        <p className="text-sm text-text-muted">{t("Choose the trigger first: each trigger has its own fields.")}</p>
      ) : null}
      {linhas.map((linha, i) => {
        // Linha nova começa na lista; só cai no modo avançado sozinha quando o
        // campo gravado não está na lista curada — a mesma regra do editor em lista.
        const avancado = linha.avancado ?? (linha.field !== "" && !campos.some((c) => c.value === linha.field));
        const curado = campos.find((c) => c.value === linha.field);
        return (
          <div key={i} className="space-y-2 rounded-md border border-border p-3" data-testid={`condicao-${i}`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-text-muted">{`${t("Condition")} ${i + 1}`}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onLinhas(linhas.filter((_, j) => j !== i))}
                aria-label={t("Remove condition")}
              >
                <Trash size={14} aria-hidden />
              </Button>
            </div>
            {avancado ? (
              <Input
                value={linha.field}
                onChange={(e) => mudar(i, { field: e.target.value })}
                placeholder={t("e.g.: lead.custom_fields.my_key")}
                aria-label={t("Field")}
              />
            ) : (
              <Select
                value={linha.field}
                onValueChange={(v) => {
                  // A condição do contato nasce com um valor aceito pela porta
                  // ("sim"); sem isso a linha nova já seria recusada ao salvar.
                  const padrao = valorPadraoDoCampo(v, linha.value);
                  mudar(i, {
                    field: v,
                    op: campos.find((c) => c.value === v)?.op ?? "eq",
                    ...(padrao === null ? {} : { value: padrao }),
                  });
                }}
              >
                <SelectTrigger aria-label={t("Field")}>
                  <SelectValue placeholder={t("Field")} />
                </SelectTrigger>
                <SelectContent>
                  {campos.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {t(c.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <div className="flex gap-2">
              <Select value={linha.op} onValueChange={(v) => mudar(i, { op: v as Op })}>
                <SelectTrigger className="w-32" aria-label={t("Operator")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(OP_LABELS) as Op[])
                    .filter((op) => operadorCabeNoCampo(op, linha.field))
                    .map((op) => (
                      <SelectItem key={op} value={op}>
                        {t(curado?.lista && op === "contains" ? "has the tag" : OP_LABELS[op])}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              {/* `esta vazio`/`esta preenchido` perguntam pelo CAMPO, não por um
                  texto: sem valor a pedir, o campo de valor não é desenhado — a
                  mesma decisão do formulário em `RuleEditor` (#2727). */}
              {OPERADORES_SEM_VALOR.has(linha.op) ? null : curado?.kind === "stage" && !avancado ? (
                <Select value={linha.value} onValueChange={(v) => mudar(i, { value: v })}>
                  <SelectTrigger className="flex-1" aria-label={t("Stage")}>
                    <SelectValue placeholder={t("Stage")} />
                  </SelectTrigger>
                  <SelectContent>
                    {etapas.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : curado?.kind === "sim_nao" && !avancado ? (
                <ValorDaCondicaoDoContato
                  campo={linha.field}
                  valor={linha.value}
                  onChange={(v) => mudar(i, { value: v })}
                />
              ) : linha.op === "campo_alterado" ? (
                <Select value={linha.value} onValueChange={(v) => mudar(i, { value: v })}>
                  <SelectTrigger className="flex-1" aria-label={t("Deal field")}>
                    <SelectValue placeholder={t("Choose the field")} />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.keys(CAMPOS_ALTERAVEIS_DO_NEGOCIO).map((nome) => (
                      <SelectItem key={nome} value={nome}>
                        {t(rotuloDoCampoAlterado(nome))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  className="flex-1"
                  value={linha.value}
                  onChange={(e) => mudar(i, { value: e.target.value })}
                  placeholder={t("Value")}
                  aria-label={t("Value")}
                />
              )}
            </div>
            <button
              type="button"
              className="text-xs text-text-muted underline underline-offset-4"
              onClick={() => mudar(i, { avancado: !avancado, ...(avancado && !curado ? { field: "" } : {}) })}
            >
              {avancado ? t("use field from list") : t("use advanced field")}
            </button>
          </div>
        );
      })}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => onLinhas([...linhas, { field: "", op: "eq", value: "" }])}
        disabled={!evento || linhas.length >= MAXIMO_DE_CONDICOES}
      >
        <Plus size={14} aria-hidden /> {t("Add condition")}
      </Button>
      <p className="text-xs text-text-muted">
        {t("Rows without a field, or without a value when the operator asks for one, are discarded on save. 10 at most.")}
      </p>
    </div>
  );
}

/* ───────────────────────── ação ───────────────────────── */

export function PainelDaAcao({
  acao,
  problemas,
  etapa,
  evento,
  onAcao,
}: {
  acao: AcaoDaRegra;
  problemas?: ProblemaDoDesenho[];
  etapa?: string;
  evento: string;
  onAcao: (acao: AcaoDaRegra) => void;
}) {
  const t = useT();
  const visual = visualDaAcao(acao.type);
  if (acao.type === "ai_decide") {
    const opcoes = Array.isArray(acao.config.opcoes)
      ? (acao.config.opcoes as Array<{ id?: unknown; rotulo?: unknown; acao?: { type?: unknown } | null }>)
      : [];
    return (
      <div className="space-y-4">
        <Cabecalho visual={visual} titulo={t("The AI decides")} etapa={etapa} />
        <Problemas lista={problemas} />
        <p className="rounded-md border border-border bg-muted p-3 text-sm text-text-muted">
          {t(
            "This step was created through the API and has no edit screen today. The designer shows it, keeps its position in the chain and saves it back without changing anything.",
          )}
        </p>
        {typeof acao.config.instrucao === "string" ? (
          <div className="space-y-1">
            <Label>{t("Instruction for the AI")}</Label>
            <p className="whitespace-pre-wrap break-words text-sm text-text">{acao.config.instrucao}</p>
          </div>
        ) : null}
        <div className="space-y-1">
          <Label>{t("Options")}</Label>
          <ul className="space-y-1 text-sm">
            {opcoes.map((o, i) => (
              <li key={i} className="rounded-md border border-border px-3 py-2">
                <span className="font-medium text-text">{typeof o.rotulo === "string" ? o.rotulo : "—"}</span>
                <span className="text-text-muted">
                  {` → ${typeof o.acao?.type === "string" ? t(ACTION_LABELS[o.acao.type as ActionType] ?? o.acao.type) : "—"}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }
  const conhecida = acao.type in ACTION_LABELS;
  return (
    <div className="space-y-4">
      <Cabecalho
        visual={visual}
        titulo={conhecida ? t(ACTION_LABELS[acao.type as ActionType]) : acao.type}
        etapa={etapa}
      />
      <Problemas lista={problemas} />
      {acoesQueFechamLaco(evento, [acao]).length > 0 ? (
        <p role="alert" className="rounded-md border border-error/40 bg-error-bg p-3 text-sm text-error-fg">
          {t(MENSAGEM_DO_LACO_DE_LEAD)}
        </p>
      ) : null}
      {conhecida ? (
        <ActionConfigForm
          action={acao as unknown as ActionItem}
          onChange={(next) => onAcao(next as unknown as AcaoDaRegra)}
        />
      ) : (
        <p className="text-sm text-text-muted">
          {t("This action doesn't exist in this installation. Delete the box or choose another action.")}
        </p>
      )}
    </div>
  );
}

/* ───────────────────────── ligação e resumo ───────────────────────── */

export function PainelDaLigacao({ origem, destino, onExcluir }: { origem: string; destino: string; onExcluir: () => void }) {
  const t = useT();
  return (
    <div className="space-y-3">
      <h2 className="text-base font-semibold text-text">{t("Connection")}</h2>
      <p className="text-sm text-text">
        {`${t("Of")} “${origem}” ${t("to")} “${destino}”.`}
      </p>
      <p className="text-xs text-text-muted">
        {t("To change the destination, drag the output dot to another box. To remove it, delete the connection.")}
      </p>
      <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={onExcluir}>
        <Trash size={14} aria-hidden className="mr-1" />
        {t("Delete connection")}
      </Button>
    </div>
  );
}

export function ResumoDaAutomacao({
  percurso,
  evento,
  problemasGerais,
  nova,
  tituloDaAcao,
}: {
  percurso: Percurso;
  evento: string;
  problemasGerais: ProblemaDoDesenho[];
  nova: boolean;
  tituloDaAcao: (acao: AcaoDaRegra) => string;
}) {
  const t = useT();
  const caixaDeCondicoes = percurso.condicoes?.data.kind === "condicoes" ? percurso.condicoes.data : null;
  // A contagem tem de espelhar o que salva: `is_empty`/`is_not_empty` não pedem
  // valor (contá-los por `value.trim()` devolvia 0 para uma regra que tem
  // condição), e um grupo preservado conta as folhas dele.
  const condicoes = caixaDeCondicoes
    ? caixaDeCondicoes.grupoPreservado
      ? contarCondicoes(caixaDeCondicoes.grupoPreservado)
      : caixaDeCondicoes.linhas.filter((l) => l.field.trim() && (OPERADORES_SEM_VALOR.has(l.op) || l.value.trim()))
          .length
    : 0;
  const emGrupo = Boolean(caixaDeCondicoes?.grupoPreservado);
  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold text-text">{t("How this automation runs")}</h2>
      <Problemas lista={problemasGerais} />
      <dl className="space-y-3 text-sm">
        <div>
          <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{t("When")}</dt>
          <dd className="text-text">{evento ? t(TRIGGER_LABELS[evento as TriggerEvent] ?? evento) : t("Choose the trigger")}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{t("If")}</dt>
          <dd className="text-text">
            {condicoes === 0
              ? t("No conditions: runs on every event.")
              : emGrupo
                ? `${condicoes} ${condicoes === 1 ? t("condition") : t("conditions")}, ${t("defined by a group that this canvas does not edit")}`
                : `${condicoes} ${condicoes === 1 ? t("condition") : t("conditions")}, ${t("all must match")}`}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{t("Then")}</dt>
          <dd>
            {percurso.acoes.length === 0 ? (
              <span className="text-text-muted">{t("No action connected.")}</span>
            ) : (
              <ol className="list-decimal space-y-0.5 pl-5 text-text">
                {percurso.acoes.map((c) => (
                  <li key={c.id}>{c.data.kind === "acao" ? tituloDaAcao(c.data.acao) : ""}</li>
                ))}
              </ol>
            )}
          </dd>
        </div>
      </dl>
      <p className="rounded-md border border-border bg-muted p-3 text-xs text-text-muted">
        {t(
          "The diagram becomes the same rule the list editor saves: the trigger, the conditions and the actions in the order of the connections. Box positions aren't saved; when opened, the designer arranges them on its own.",
        )}
      </p>
      {nova ? <p className="text-xs text-text-muted">{t("The automation starts paused. Review it and turn it on when you're ready.")}</p> : null}
      <p className="text-xs text-text-muted">
        {t("Click a box to configure it. In the palette, clicking places the box right after the selected one, already connected.")}
      </p>
    </div>
  );
}

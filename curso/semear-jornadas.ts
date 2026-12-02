import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { exigirHttpLocal } from "./seguranca";
import { exigir, semErro, type Contexto } from "./semear-demonstracao";
import {
  idDaHistoria,
  lerHistorias,
  receitas,
  evolucaoDoCaso,
  type Historia,
  type Receita,
} from "./receitas-jornadas";
import { textoDaDemonstracao, traducaoDaDemonstracao } from "./espanhol-demonstracao";
import { idiomaDaCaptura } from "./configuracao";

export async function contextoDaBancada(): Promise<Contexto> {
  const url = exigirHttpLocal(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("defina SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const accounts = JSON.parse(
    readFileSync(new URL("./saida/contas.json", import.meta.url), "utf8"),
  ) as Record<string, { email: string }>;
  const users = await db.auth.admin.listUsers({ perPage: 1000 });
  semErro(users, "contas da bancada");
  const user = (role: string) => {
    const id = users.data.users.find((u) => u.email === accounts[role]?.email)?.id;
    if (!id) throw new Error(`semeie a base primeiro: conta ${role} ausente`);
    return id;
  };
  const person = { helena: user("admin"), ana: user("agent"), carlos: user("manager") };
  const { organization_id: org } = exigir(
    await db
      .from("user_organizations")
      .select("organization_id")
      .eq("user_id", person.helena)
      .eq("role", "admin")
      .single(),
    "organização da bancada",
  ) as { organization_id: string };
  const { id: session } = exigir(
    await db
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", org)
      .is("archived_at", null)
      .order("created_at")
      .limit(1)
      .single(),
    "canal da bancada",
  ) as { id: string };
  const { id: agentId } = exigir(
    await db
      .from("ai_agents")
      .select("id")
      .eq("organization_id", org)
      .order("created_at")
      .limit(1)
      .single(),
    "agente da bancada",
  ) as { id: string };
  const { id: pipelineId } = exigir(
    await db
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", org)
      .eq("is_default", true)
      .single(),
    "funil da bancada",
  ) as { id: string };
  const stages = exigir(
    await db
      .from("crm_stages")
      .select("id")
      .eq("pipeline_id", pipelineId)
      .eq("organization_id", org)
      .order("position"),
    "etapas",
  ) as Array<{ id: string }>;
  return {
    db,
    org,
    pessoa: person,
    sessao: session,
    agenteId: agentId,
    funil: { id: pipelineId, etapas: stages.map((e) => e.id) },
  };
}

export function horarioDaHistoria(rescheduled = false) {
  const sp = new Date(Date.now() - 3 * 3_600_000);
  return new Date(
    Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() + (rescheduled ? 2 : 1), 20),
  ).toISOString();
}

type WorkbenchInterval = { starts_at: string; ends_at: string };

export function horarioLivreDaBancada(
  preferred: string,
  busy: WorkbenchInterval[],
  own?: WorkbenchInterval,
): string {
  const halfHour = 30 * 60_000;
  const day = (instant: number) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(instant));
  const request = Date.parse(preferred);
  const intervals = busy.map((i) => ({
    inicio: Date.parse(i.starts_at),
    fim: Date.parse(i.ends_at),
  }));
  if (
    !Number.isFinite(request) ||
    intervals.some(
      (i) => !Number.isFinite(i.inicio) || !Number.isFinite(i.fim) || i.fim <= i.inicio,
    )
  ) {
    throw new Error("intervalo inválido na agenda fictícia da bancada");
  }
  const collides = (start: number, end: number) =>
    intervals.some((i) => i.inicio < end && i.fim > start);
  if (own && day(Date.parse(own.starts_at)) === day(request)) {
    const start = Date.parse(own.starts_at),
      end = Date.parse(own.ends_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || collides(start, end)) {
      throw new Error("o horário próprio da história deixou de estar livre na bancada");
    }
    return own.starts_at;
  }
  let start = request;
  for (const interval of intervals.sort((a, b) => a.inicio - b.inicio)) {
    if (start + halfHour <= interval.inicio) break;
    if (interval.inicio < start + halfHour && interval.fim > start) {
      start = Math.ceil(interval.fim / halfHour) * halfHour;
    }
  }
  if (day(start) !== day(request) || day(start + halfHour - 1) !== day(request)) {
    throw new Error("o dia escolhido pela história está ocupado; revise a bancada");
  }
  return new Date(start).toISOString();
}

export async function semearCena(
  ctx: Contexto,
  story: Historia,
  recipe: Receita,
  index: number,
) {
  const { db, org, pessoa: person, sessao: session, agenteId: agentId, funil: pipeline } = ctx;
  if (index === 0) {
    for (const [table, entity] of [
      ["calendar_appointments", 3],
      ["crm_tasks", 4],
      ["crm_leads", 5],
      ["agent_cases", 6],
      ["conversations", 2],
      ["contacts", 1],
      ["channel_sessions", 9],
    ] as const) {
      semErro(
        await db
          .from(table)
          .delete()
          .eq("organization_id", org)
          .in(
            "id",
            receitas.map((r) => idDaHistoria(r.jornada, entity)),
          ),
        `limpar histórias anteriores em ${table}`,
      );
    }
  }
  const scene = story.cenas[index]!;
  const id = (entity: number) => idDaHistoria(story.id, entity);
  const conversation = id(2),
    task = id(4),
    deal = id(5),
    caseItem = id(6);
  let contact = id(1),
    storySession = session;
  let existingContact = false;
  let appointment = id(3);
  let appointmentStart: string | null = null;
  let appointmentTimezone = "America/Sao_Paulo",
    appointmentStatus = "confirmed";
  let calendarAssignee = story.id === "clinicas-remarcar-sessao" ? person.ana : person.helena;
  const title =
    story.id === "clinicas-primeira-consulta"
      ? textoDaDemonstracao("Avaliação Postural — Marina Exemplo")
      : story.id === "clinicas-remarcar-sessao"
        ? textoDaDemonstracao("Sessão de fisioterapia — Rui")
        : story.id === "infoprodutos-acesso"
          ? textoDaDemonstracao("Erro 403 na aula 3 — Fotografia na Prática")
          : `${textoDaDemonstracao(story.titulo)} — ${recipe.pessoa}`;
  const caseTitle = `${title} · ${textoDaDemonstracao("demonstração")}`;
  const now = Date.now();
  const at = (i: number) => new Date(now - (10 - i) * 60_000).toISOString();
  const automatic =
    story.id === "e-commerce-consultar-pedido" ||
    story.id === "infoprodutos-acesso" ||
    (story.id === "clinicas-primeira-consulta" && index < 3);
  const company = story.empresa.replace(/ \(fictícia\)$/, "");
  if (story.id === "e-commerce-consultar-pedido") {
    const original = await db
      .from("contacts")
      .select("id")
      .eq("organization_id", org)
      .eq("phone_number", "+5511000000997")
      .is("is_merged_into", null)
      .maybeSingle();
    semErro(original, "contato da fonte fictícia");
    if (original.data) {
      contact = original.data.id;
      existingContact = true;
    }
    storySession = id(9);
    semErro(
      await db.from("channel_sessions").upsert({
        id: storySession,
        organization_id: org,
        provider: "waha",
        waha_session_name: "curso-loja-reconstituicao",
        webhook_secret_encrypted: "\\x00",
        status: "STOPPED",
        display_name: textoDaDemonstracao("Casa das Trilhas · demonstração sem envio"),
        phone_number: null,
      }),
      "canal exclusivo da reconstituição",
    );
  }
  semErro(
    await db
      .from("message_templates")
      .delete()
      .eq("organization_id", org)
      .in(
        "title",
        [
          "Horários da nutricionista",
          "Endereço da clínica",
          "Preparo para exame de sangue",
        ].flatMap((title) => [title, traducaoDaDemonstracao(title) ?? title]),
      ),
    "retirar respostas rápidas clínicas",
  );
  semErro(
    await db
      .from("organizations")
      .update({ display_name: company, legal_name: company })
      .eq("id", org),
    "nome fictício da história",
  );
  if (storySession === session)
    semErro(
      await db
        .from("channel_sessions")
        .update({ display_name: `${company} · ${textoDaDemonstracao("demonstração")}` })
        .eq("id", session)
        .eq("organization_id", org),
      "nome do canal",
    );
  semErro(
    await db
      .from("ai_agents")
      .update({ name: `${textoDaDemonstracao("Assistant")} · ${company}` })
      .eq("id", agentId)
      .eq("organization_id", org),
    "nome do agente",
  );
  if (!existingContact)
    semErro(
      await db.from("contacts").upsert({
        id: contact,
        organization_id: org,
        name: recipe.pessoa,
        phone_number:
          story.id === "e-commerce-consultar-pedido"
            ? "+5511000000997"
            : `+551199900${String(receitas.indexOf(recipe) + 1).padStart(4, "0")}`,
        tags: ["exemplo-ficticio"],
      }),
      "contato fictício",
    );
  semErro(
    await db.from("conversations").upsert({
      id: conversation,
      organization_id: org,
      contact_id: contact,
      channel_session_id: storySession,
      status: "claimed",
      bot_silenced_until: "infinity",
    }),
    "conversa fictícia",
  );
  semErro(
    await db.from("messages").delete().eq("organization_id", org).eq("conversation_id", conversation),
    "limpar mensagens da história",
  );
  semErro(
    await db
      .from("conversation_notes")
      .delete()
      .eq("organization_id", org)
      .eq("conversation_id", conversation),
    "limpar notas da história",
  );
  for (const [i] of story.cenas.slice(0, index + 1).entries()) {
    semErro(
      await db.from("messages").insert({
        organization_id: org,
        conversation_id: conversation,
        contact_id: contact,
        channel_session_id: storySession,
        type: "text",
        body: textoDaDemonstracao(recipe.cenas[i]!.mensagem),
        direction: "inbound",
        status: "received",
        sent_via: "external_device",
        sent_at: at(i),
        created_at: at(i),
        metadata: { curso_roteiro: true },
      }),
      "mensagem fictícia",
    );
    if (recipe.cenas[i]!.resposta)
      semErro(
        await db.from("messages").insert({
          organization_id: org,
          conversation_id: conversation,
          contact_id: contact,
          channel_session_id: storySession,
          type: "text",
          body: textoDaDemonstracao(recipe.cenas[i]!.resposta),
          direction: "outbound",
          status: "read",
          sent_via: recipe.cenas[i]!.resposta_observada ? "ai" : "user",
          sent_by_user_id: recipe.cenas[i]!.resposta_observada ? null : person.helena,
          sent_at: new Date(Date.parse(at(i)) + 10_000).toISOString(),
          created_at: new Date(Date.parse(at(i)) + 10_000).toISOString(),
          metadata: { curso_roteiro: true },
        }),
        "resposta humana encenada",
      );
  }
  semErro(
    await db.rpc("fn_mark_conversation_message", {
      p_conv: conversation,
      p_direction: recipe.cenas[index]!.resposta ? "outbound" : "inbound",
      p_preview: textoDaDemonstracao(
        recipe.cenas[index]!.resposta || recipe.cenas[index]!.mensagem,
      ),
      p_at: recipe.cenas[index]!.resposta
        ? new Date(Date.parse(at(index)) + 10_000).toISOString()
        : at(index),
    }),
    "resumo da conversa",
  );
  if (!automatic)
    semErro(
      await db.rpc("fn_conversation_assign", {
        p_organization_id: org,
        p_conversation_id: conversation,
        p_to_user_id: person.helena,
        p_reason: "claim",
      }),
      "responsável da história",
    );
  semErro(
    await db
      .from("conversations")
      .update({
        ...(automatic
          ? {
              status: "ai_handling",
              assignee_kind: "ai",
              assigned_to_user_id: null,
              bot_silenced_until: null,
            }
          : { bot_silenced_until: "infinity" }),
        unread_count_for_assignee: 0,
      })
      .eq("id", conversation)
      .eq("organization_id", org),
    "pausa da demonstração",
  );
  if (index > 0)
    semErro(
      await db.from("conversation_notes").insert({
        organization_id: org,
        conversation_id: conversation,
        created_by_user_id: person.helena,
        created_by_name: "Helena Prado",
        body: `${recipe.pessoa} · ${textoDaDemonstracao(scene.titulo)}\n${textoDaDemonstracao(story.contexto)} ${textoDaDemonstracao("Next step")}: ${textoDaDemonstracao(scene.valor)}`,
        created_at: at(index + 1),
      }),
      "nota da etapa",
    );

  const surfaces = recipe.cenas.slice(0, index + 1).map((c) => c.superficie);
  for (const [table, entity] of [
    ["crm_tasks", task],
    ["crm_leads", deal],
    ["agent_cases", caseItem],
  ] as const) {
    semErro(
      await db.from(table).delete().eq("organization_id", org).eq("id", entity),
      `repor ${table}`,
    );
  }
  if (!surfaces.includes("agenda"))
    semErro(
      await db
        .from("calendar_appointments")
        .delete()
        .eq("organization_id", org)
        .eq("id", appointment),
      "limpar compromisso próprio",
    );
  if (surfaces.includes("agenda")) {
    const preferred =
      story.id === "clinicas-primeira-consulta"
        ? "2026-10-27T12:30:00.000Z"
        : horarioDaHistoria(story.id === "clinicas-remarcar-sessao" && index >= 2);
    const existing = exigir(
      await db
        .from("calendar_appointments")
        .select("id, starts_at, ends_at")
        .eq("organization_id", org)
        .eq("id", appointment),
      "compromisso próprio",
    ) as Array<WorkbenchInterval & { id: string }>;
    let starts = preferred;
    if (story.id !== "clinicas-primeira-consulta") {
      const busy = exigir(
        await db
          .from("calendar_appointments")
          .select("starts_at, ends_at")
          .eq("organization_id", org)
          .eq("owner_user_id", calendarAssignee)
          .in("status", ["pending", "confirmed"])
          .neq("id", appointment),
        "intervalos ocupados da bancada",
      ) as WorkbenchInterval[];
      starts = horarioLivreDaBancada(preferred, busy, existing[0]);
    }
    appointmentStart = starts;
    const pilot =
      story.id === "clinicas-primeira-consulta" && idiomaDaCaptura() === "pt-BR"
        ? (exigir(
            await db
              .from("calendar_appointments")
              .select("id, owner_user_id, starts_at, time_zone, status")
              .eq("organization_id", org)
              .eq("title", title)
              .eq("starts_at", starts)
              .in("status", ["confirmed", "pending"])
              .neq("id", appointment),
            "compromisso do piloto",
          ) as Array<{
            id: string;
            owner_user_id: string | null;
            starts_at: string;
            time_zone: string;
            status: string;
          }>)
        : [];
    if (pilot.length > 1) throw new Error("piloto clínico ambíguo: mais de um compromisso");
    if (pilot[0]) {
      appointment = pilot[0].id;
      calendarAssignee = pilot[0].owner_user_id ?? person.helena;
      appointmentStart = pilot[0].starts_at;
      appointmentTimezone = pilot[0].time_zone;
      appointmentStatus = pilot[0].status;
    } else {
      const fields = {
        organization_id: org,
        contact_id: contact,
        title: title,
        starts_at: starts,
        ends_at: new Date(Date.parse(starts) + 30 * 60_000).toISOString(),
        time_zone: "America/Sao_Paulo",
        status: "confirmed",
        owner_user_id: calendarAssignee,
        location_kind: "in_person",
        location_details: company,
        description: textoDaDemonstracao(story.contexto),
        notes: textoDaDemonstracao(scene.operacao),
        created_by_kind: "user",
        created_by_user_id: person.helena,
        source: "ui",
      };
      semErro(
        existing.length
          ? await db
              .from("calendar_appointments")
              .update(fields)
              .eq("organization_id", org)
              .eq("id", appointment)
          : await db.from("calendar_appointments").insert({ id: appointment, ...fields }),
        "compromisso da história",
      );
    }
  }
  if (surfaces.includes("negocio")) {
    semErro(
      await db
        .from("crm_pipelines")
        .update({ name: `${company} · ${textoDaDemonstracao("oportunidades")}` })
        .eq("organization_id", org)
        .eq("id", pipeline.id),
      "funil da história",
    );
    for (const [i, name] of [
      "Novo interesse",
      "Under review",
      "Next step",
      "Acompanhamento",
    ].entries()) {
      if (pipeline.etapas[i])
        semErro(
          await db
            .from("crm_stages")
            .update({ name: textoDaDemonstracao(name) })
            .eq("organization_id", org)
            .eq("id", pipeline.etapas[i]),
          "etapa do funil",
        );
    }
    semErro(
      await db.from("crm_leads").insert({
        id: deal,
        organization_id: org,
        pipeline_id: pipeline.id,
        stage_id: pipeline.etapas[index >= 3 ? 2 : 0],
        contact_id: contact,
        title: title,
        status: "open",
        value_cents: 0,
        currency: "BRL",
      }),
      "negócio aberto",
    );
  }
  const taskStatus = recipe.cenas[index]!.tarefa_status;
  if (surfaces.includes("tarefa") && !taskStatus)
    throw new Error("receita sem situação da tarefa nesta cena");
  if (surfaces.includes("tarefa"))
    semErro(
      await db.from("crm_tasks").insert({
        id: task,
        organization_id: org,
        title: title,
        description: textoDaDemonstracao(scene.operacao),
        contact_id: contact,
        lead_id: surfaces.includes("negocio") ? deal : null,
        status: taskStatus,
        priority: "medium",
        assigned_to: person.helena,
        created_by: person.helena,
        due_date: horarioDaHistoria(),
      }),
      "tarefa da equipe",
    );
  if (surfaces.includes("caso")) {
    const evolution = evolucaoDoCaso(recipe, index);
    semErro(
      await db.from("agent_cases").insert({
        id: caseItem,
        organization_id: org,
        conversation_id: conversation,
        agent_id: agentId,
        status: evolution.status,
        kind: "duvida",
        source: "agent",
        title: caseTitle,
        summary: textoDaDemonstracao(story.contexto),
        blocker: textoDaDemonstracao(story.cenas[1]!.operacao),
        opened_at: at(1),
        closed_at: evolution.fechado ? at(index + 1) : null,
      }),
      "caso demonstrativo",
    );
    semErro(
      await db.from("agent_case_events").insert({
        organization_id: org,
        case_id: caseItem,
        kind: "opened",
        actor_kind: "system",
        body: textoDaDemonstracao(
          "Estado semeado para o roteiro demonstrativo; não é execução observada de IA.",
        ),
        created_at: at(1),
      }),
      "origem do exemplo",
    );
    if (evolution.eventos.length)
      semErro(
        await db.from("agent_case_events").insert(
          evolution.eventos.map((event, i) => ({
            organization_id: org,
            case_id: caseItem,
            kind: event.kind,
            actor_kind: event.actor_kind,
            actor_user_id: event.actor_kind === "human" ? person.helena : null,
            human_action: event.human_action ?? null,
            body: textoDaDemonstracao(event.body),
            created_at: new Date(Date.parse(at(event.cena)) + i * 1000).toISOString(),
          })),
        ),
        "evolução demonstrativa do caso",
      );
  }
  if (surfaces.includes("configuracao-externa") || surfaces.includes("fonte-externa")) {
    semErro(
      await db.from("platform_config").upsert(
        {
          chave: "MODULO_BANCO_EXTERNO",
          valor: "ligado",
          eh_segredo: false,
          semeado_do_env: false,
          updated_by: person.helena,
        },
        { onConflict: "chave" },
      ),
      "habilitar tela de configuração",
    );
  }
  return {
    contato: contact,
    conversa: conversation,
    compromisso: appointment,
    tarefa: task,
    negocio: deal,
    caso: caseItem,
    titulo: title,
    casoTitulo: caseTitle,
    empresa: company,
    responsavelAgenda: calendarAssignee,
    inicioCompromisso: appointmentStart,
    fusoCompromisso: appointmentTimezone,
    statusCompromisso: appointmentStatus,
    tarefaStatus: taskStatus,
  };
}

async function main() {
  const story = lerHistorias().find((h) => h.id === process.argv[2]);
  if (!story) throw new Error("informe o ID de uma jornada");
  const recipe = receitas.find((r) => r.jornada === story.id)!;
  const index = process.argv[3] ? story.cenas.findIndex((c) => c.id === process.argv[3]) : 0;
  if (index < 0) throw new Error("cena desconhecida");
  await semearCena(await contextoDaBancada(), story, recipe, index);
  console.info(`estado semeado: ${story.id}/${story.cenas[index]!.id}`);
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)
) {
  main().catch(() => {
    console.error("Falha ao semear jornada; confira a bancada local e o catálogo.");
    process.exitCode = 1;
  });
}

import pg from "pg";

import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, requireValue, assertNoError } from "../semear-demonstracao";
import { requireLocalDatabase } from "../seguranca";

const POST_ASSESSMENT = "d1050000-0000-4000-8000-000000000001";
const WELCOME_MESSAGE = "d1050000-0000-4000-8000-000000000002";

type Priority = "low" | "medium" | "high" | "urgent";
type Assignment = "dono_do_lead" | { usuario_id: string };

const step = (
  order: number,
  title: string,
  expires_in_days: number,
  priority: Priority,
  assign_the: Assignment,
) => ({ ordem: order, titulo: demo(title), descricao: null, vence_em_dias: expires_in_days, prioridade: priority, atribuir_a: assign_the });

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  const ana = { usuario_id: person.ana };

  const plans = [
    {
      id: POST_ASSESSMENT,
      nome: demo("Pós-avaliação de fisioterapia"),
      descricao: demo("Para quem fez a avaliação e ainda não fechou o pacote de sessões."),
      passos: [
        step(1, "Ligar para {{contact.name}} e tirar as dúvidas sobre o pacote", 1, "high", "dono_do_lead"),
        step(2, "Enviar os horários livres da semana para {{contact.name}}", 2, "medium", "dono_do_lead"),
        step(3, "Perguntar se {{contact.name}} quer fechar o pacote", 5, "medium", "dono_do_lead"),
      ],
    },
    {
      id: WELCOME_MESSAGE,
      nome: demo("Boas-vindas ao paciente novo"),
      descricao: demo("Para quem acabou de fechar o tratamento na clínica."),
      passos: [
        step(1, "Conferir o cadastro e o convênio de {{contact.name}}", 0, "high", ana),
        step(2, "Enviar as orientações da primeira sessão", 1, "medium", ana),
        step(3, "Ligar para saber como foi a primeira sessão", 7, "medium", "dono_do_lead"),
      ],
    },
  ];

  const url = process.env.SUPABASE_DB_URL;
  if (url) {
    const cli = new pg.Client({ connectionString: requireLocalDatabase(url) });
    await cli.connect();
    try {
      const r = await cli.query(
        `update public.organizations
            set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{task_plans}', $2::jsonb, true)
          where id = $1`,
        [org, JSON.stringify(plans)],
      );
      if (r.rowCount !== 1) throw new Error("Postgres direto não corresponde à organização da bancada Supabase");
    } finally {
      await cli.end();
    }
    return;
  }

  const row = requireValue(await db.from("organizations").select("settings").eq("id", org).single(), "settings") as {
    settings: Record<string, unknown> | null;
  };
  assertNoError(
    await db.from("organizations").update({ settings: { ...(row.settings ?? {}), task_plans: plans } }).eq("id", org),
    "planos de tarefa da clínica",
  );
}

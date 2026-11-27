import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CHANNEL_PROVIDER_SOCIAL,
  CHANNEL_PROVIDER_WACALLS,
  DEFAULT_CHANNEL_PROVIDER,
  PROVIDERS_DE_MENSAGEM,
} from "@/lib/channels/capabilities";
import { canalAceitaTextoLivreAgora } from "@/lib/channels/janela";

import { decidirRemetenteDoLembrete } from "@/lib/agenda/remetente-do-lembrete";
import { degrausPendentes, estaNaHora, montarLembrete } from "./route";

const MIN = 60_000;

describe("estaNaHora", () => {
  const now = new Date("2026-08-31T12:00:00Z");

  it("não avisa cedo demais", () => {
    // appointment in 3h, 60 min of lead time: not yet.
    const startsAt = new Date(now.getTime() + 180 * MIN);
    expect(estaNaHora(now, startsAt, 60)).toBe(false);
  });

  it("avisa quando a antecedência é alcançada", () => {
    const startsAt = new Date(now.getTime() + 59 * MIN);
    expect(estaNaHora(now, startsAt, 60)).toBe(true);
  });

  it("avisa no instante exato da fronteira", () => {
    const startsAt = new Date(now.getTime() + 60 * MIN);
    expect(estaNaHora(now, startsAt, 60)).toBe(true);
  });

  it("NÃO avisa compromisso que já começou", () => {
    // Reminding at 15h about a 14h pickup isn't a reminder, it's noise.
    const startsAt = new Date(now.getTime() - 1 * MIN);
    expect(estaNaHora(now, startsAt, 1440)).toBe(false);
  });

  it("NÃO avisa compromisso que começa exatamente agora", () => {
    expect(estaNaHora(now, new Date(now.getTime()), 1440)).toBe(false);
  });

  it("antecedência longa não antecipa o que ainda está longe", () => {
    // 30 days of lead time (the column cap) with the appointment in 31 days.
    const startsAt = new Date(now.getTime() + 31 * 24 * 60 * MIN);
    expect(estaNaHora(now, startsAt, 43_200)).toBe(false);
  });
});

describe("montarLembrete", () => {
  const when = new Date("2026-08-31T12:45:00Z"); // 09:45 em São Paulo

  it("diz o quê, quando e onde", () => {
    const text = montarLembrete({
      nomeDoContato: "Rose",
      titulo: "Retirada de manipulado — Poços de Caldas",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: "R. Ceará, 300 — Centro",
    });

    expect(text).toContain("Rose");
    expect(text).toContain("Retirada de manipulado — Poços de Caldas");
    expect(text).toContain("09:45");
    expect(text).toContain("R. Ceará, 300 — Centro");
  });

  it("respeita o fuso da organização", () => {
    const emManaus = montarLembrete({
      nomeDoContato: null,
      titulo: "Retirada",
      quando: when,
      timezone: "America/Manaus", // one hour behind São Paulo
      local: null,
    });
    expect(emManaus).toContain("08:45");
    expect(emManaus).not.toContain("09:45");
  });

  it("sem nome, cumprimenta sem inventar", () => {
    const text = montarLembrete({
      nomeDoContato: null,
      titulo: "Retirada",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: null,
    });
    expect(text.startsWith("Hi!")).toBe(true);
    expect(text).not.toContain("null");
    expect(text).not.toContain("undefined");
  });

  it("sem endereço, não promete um", () => {
    const text = montarLembrete({
      nomeDoContato: "Ana",
      titulo: "Retirada",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: null,
    });
    expect(text).not.toContain("Address");
  });

  it("molde próprio interpola nome, dia e hora, e deixa chave desconhecida no texto", () => {
    const text = montarLembrete({
      nomeDoContato: "Ian Couto",
      titulo: "Support",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: "Sala 2",
      molde: "Oi {{primeiro_nome}}! {{titulo}} {{dia}} às {{hora}} em {{endereco}}. {{foo}}",
      tipoNome: "Consultation",
    });
    expect(text).toBe("Oi Ian! Atendimento segunda-feira, 31/08 às 09:45 em Sala 2. {{foo}}");
  });

  it("molde em branco cai na frase padrão", () => {
    const withTemplate = montarLembrete({
      nomeDoContato: "Ana",
      titulo: "Retirada",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: null,
      molde: "   ",
    });
    const withoutTemplate = montarLembrete({
      nomeDoContato: "Ana",
      titulo: "Retirada",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: null,
    });
    expect(withTemplate).toBe(withoutTemplate);
  });
});

describe("montarLembrete — o link da reunião (Google Meet)", () => {
  const when = new Date("2026-11-10T17:00:00Z"); // 14:00 em São Paulo
  const MEET = "https://meet.google.com/abc-defg-hij";
  const base = { nomeDoContato: "Maria", titulo: "Sales meeting", quando: when, timezone: "America/Sao_Paulo", local: null };

  it("link pronto vai na frase padrão", () => {
    const text = montarLembrete({ ...base, linkDaReuniao: { estado: "pronto", url: MEET } });
    expect(text).toContain("14:00");
    expect(text).toContain(`Link da reunião: ${MEET}`);
  });

  it("link pendente: não inventa URL e diz que ele chega pela conversa", () => {
    const text = montarLembrete({ ...base, linkDaReuniao: { estado: "pendente", url: null } });
    expect(text).not.toContain("https://");
    expect(text).toContain("The meeting link arrives here as soon as it's ready.");
  });

  it("molde com {{link}} usa o link no lugar, sem repetir", () => {
    const text = montarLembrete({
      ...base,
      molde: "Oi {{primeiro_nome}}! Nossa reunião é {{quando}}: {{link}}",
      linkDaReuniao: { estado: "pronto", url: MEET },
    });
    expect(text).toBe(`Oi Maria! Nossa reunião é terça-feira, 10/11 às 14:00: ${MEET}`);
  });

  it("molde SEM {{link}} ganha o link no fim — reunião online nunca sai sem como entrar", () => {
    const text = montarLembrete({
      ...base,
      molde: "Oi {{primeiro_nome}}! Até {{hora}}.",
      linkDaReuniao: { estado: "pronto", url: MEET },
    });
    expect(text).toBe(`Oi Maria! Até 14:00.\nLink da reunião: ${MEET}`);
  });

  it("presencial continua igual: nenhuma linha de link", () => {
    const withLink = montarLembrete({ ...base, linkDaReuniao: { estado: "nao_e_meet", url: null } });
    expect(withLink).toBe(montarLembrete(base));
  });
});

describe("isolamento entre organizações (estrutural)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("resolve o contato DENTRO da organização do compromisso", () => {
    const contactLookup = source.slice(source.indexOf('.from("contacts")'));
    expect(source).toContain('.from("contacts")');
    expect(contactLookup.slice(0, 400)).toContain('.eq("organization_id", org)');
  });

  it("resolve o canal DENTRO da organização do compromisso", () => {
    const remetente = readFileSync(join(__dirname, "../../../../../lib/agenda/remetente-do-lembrete.ts"), "utf8");
    const channelLookup = remetente.slice(remetente.indexOf('.from("channel_sessions")'));
    expect(remetente).toContain('.from("channel_sessions")');
    expect(channelLookup.slice(0, 400)).toContain('.eq("organization_id", org)');
  });

  it("carimba o compromisso DENTRO da organização dele", () => {
    const carimbo = source.slice(source.indexOf("reminder_sent_at: new Date()"));
    expect(carimbo.slice(0, 400)).toContain('.eq("organization_id", org)');
  });

  it("a organização vem da linha do compromisso, nunca de parâmetro", () => {
    expect(source).toContain("const org = linha.organization_id");
    // control: if anyone swaps it for a query-string read, this fails.
    expect(source).not.toContain("searchParams.get(\"organization_id\")");
  });
});

describe("degrausPendentes — o lembrete que tem mais de um degrau", () => {
  const startsAt = new Date("2026-09-20T14:00:00.000Z");
  const base = { comeca: startsAt, principal: 1440, extras: [180], jaEnviados: null as number[] | null };

  it("dois dias antes não deve nada — nem o degrau mais antecipado venceu", () => {
    expect(degrausPendentes({ ...base, agora: new Date("2026-09-18T14:00:00.000Z") })).toEqual([]);
  });

  it("um dia antes deve só o degrau de um dia", () => {
    expect(degrausPendentes({ ...base, agora: new Date("2026-09-19T15:00:00.000Z") })).toEqual([1440]);
  });

  it("três horas antes, com o de um dia já enviado, deve o de três horas", () => {
    expect(
      degrausPendentes({ ...base, agora: new Date("2026-09-20T11:30:00.000Z"), jaEnviados: [1440] }),
    ).toEqual([180]);
  });

  it("com os dois já enviados não deve nada — é o que impede a mensagem repetida", () => {
    expect(
      degrausPendentes({ ...base, agora: new Date("2026-09-20T13:00:00.000Z"), jaEnviados: [1440, 180] }),
    ).toEqual([]);
  });

  it("cron parado: dois degraus vencidos saem JUNTOS, para virarem uma mensagem só", () => {
    // Whoever calls it sends one text and stamps both. If this function returned one
    // per run, the person would get the same notice twice in a row.
    expect(degrausPendentes({ ...base, agora: new Date("2026-09-20T13:00:00.000Z") })).toEqual([1440, 180]);
  });

  it("depois de começar não deve nada — lembrete atrasado não é lembrete", () => {
    expect(degrausPendentes({ ...base, agora: new Date("2026-09-20T14:00:00.000Z") })).toEqual([]);
  });

  it("sem extras se comporta exatamente como antes", () => {
    const so = { ...base, extras: null };
    expect(degrausPendentes({ ...so, agora: new Date("2026-09-19T15:00:00.000Z") })).toEqual([1440]);
    expect(degrausPendentes({ ...so, agora: new Date("2026-09-19T15:00:00.000Z"), jaEnviados: [1440] })).toEqual([]);
  });

  it("extra igual ao principal não duplica o aviso", () => {
    expect(
      degrausPendentes({ ...base, extras: [1440], agora: new Date("2026-09-19T15:00:00.000Z") }),
    ).toEqual([1440]);
  });
});

describe("o cron NÃO pode filtrar por reminder_sent_at", () => {
  it("o filtro antigo não voltou — com ele o segundo degrau nunca sairia", () => {
    const source = readFileSync(join(__dirname, "route.ts"), "utf8").replace(/--[^\n]*|\/\/[^\n]*/g, "");
    expect(source).not.toMatch(/\.is\(\s*["']reminder_sent_at["']/);
    expect(source).toMatch(/reminder_sent_offsets_minutes/);
  });

  it("lê o texto POR degrau — senão extra sai com a frase do principal", () => {
    const source = readFileSync(join(__dirname, "route.ts"), "utf8");
    expect(source).toMatch(/reminder_bodies/);
    expect(source).toMatch(/moldeDoDegrau/);
  });
});

describe("a rota lê a régua da remarcação (#2230)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("seleciona starts_at_marked_at — sem a coluna na consulta não há por onde saber que a data mudou", () => {
    const query = source.slice(source.indexOf(".select("), source.indexOf('.eq("status"'));
    expect(query).toContain("starts_at_marked_at");
  });

  it("repassa os dois instantes para degrausPendentes e deixa a função decidir", () => {
    expect(source).toContain("remarcadoEm: linha.starts_at_marked_at");
    expect(source).toContain("criadoEm: linha.created_at");
    // The precedence lives in the function, not in the route: `remarcadoEm` knows about
    // the move and `criadoEm` is the fallback for a row never rescheduled.
    expect(source).toContain("input.remarcadoEm ?? input.criadoEm");
  });
});

describe("a rota repassa o instante do último carimbo (#2243)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("seleciona reminder_sent_at — a lista diz QUAIS degraus saíram, mas não QUANDO", () => {
    const query = source.slice(source.indexOf(".select("), source.indexOf('.eq("status"'));
    expect(query).toContain("reminder_sent_at");
  });

  it("repassa enviadoEm e deixa a limpeza morar na regra, não na rota", () => {
    expect(source).toContain("enviadoEm: linha.reminder_sent_at");
    expect(source).toContain("input.enviadoEm");
    expect(source).not.toMatch(/\.is\(\s*["']reminder_sent_at["']/);
  });
});

describe("degrausPendentes — a véspera não sai no dia em que a reunião foi marcada", () => {
  // Tomorrow 14h in São Paulo (17h UTC); 1-day and 1-hour notices.
  const startsAt = new Date("2026-10-06T17:00:00.000Z");
  const base = { comeca: startsAt, principal: 1440, extras: [60], jaEnviados: null as number[] | null, timezone: "America/Sao_Paulo" };

  it("marcou hoje às 9h para amanhã às 14h: a véspera de hoje às 14h não sai", () => {
    const createdAt = new Date("2026-10-05T12:00:00.000Z");
    expect(degrausPendentes({ ...base, criadoEm: createdAt, agora: new Date("2026-10-05T17:00:00.000Z") })).toEqual([]);
  });

  it("o aviso de 1 hora continua saindo amanhã", () => {
    const createdAt = new Date("2026-10-05T12:00:00.000Z");
    expect(degrausPendentes({ ...base, criadoEm: createdAt, agora: new Date("2026-10-06T16:00:00.000Z") })).toEqual([60]);
  });

  it("marcou ontem para amanhã: a véspera sai normalmente hoje", () => {
    const createdAt = new Date("2026-10-04T12:00:00.000Z");
    expect(degrausPendentes({ ...base, criadoEm: createdAt, agora: new Date("2026-10-05T17:00:00.000Z") })).toEqual([1440]);
  });

  it("o dia é o do fuso da organização, não o UTC", () => {
    // 22h in SP is already the next day in UTC; for SP the eve (day 5, 14h) is the same day.
    const createdAt = new Date("2026-10-05T01:00:00.000Z"); // dia 4, 22h em SP
    expect(degrausPendentes({ ...base, criadoEm: createdAt, agora: new Date("2026-10-05T17:00:00.000Z") })).toEqual([1440]);
  });

  it("aviso curto no dia da marcação não é afetado", () => {
    // Booked today at 10h for today at 18h: the 17h notice goes out.
    const todayAt18 = new Date("2026-10-05T21:00:00.000Z");
    expect(
      degrausPendentes({ ...base, comeca: todayAt18, criadoEm: new Date("2026-10-05T13:00:00.000Z"), agora: new Date("2026-10-05T20:00:00.000Z") }),
    ).toEqual([60]);
  });

  it("sem fuso a guarda fica fora do caminho", () => {
    const createdAt = new Date("2026-10-05T12:00:00.000Z");
    expect(degrausPendentes({ ...base, timezone: null, criadoEm: createdAt, agora: new Date("2026-10-05T17:00:00.000Z") })).toEqual([1440]);
  });
});

describe("vesperaNoDiaDaMarcacao — fuso ilegível não derruba a rodada", () => {
  it("fuso inválido devolve false em vez de lançar (o cron é de todas as organizações)", async () => {
    const { vesperaNoDiaDaMarcacao } = await import("./route");
    const marcadoEm = new Date("2026-10-05T12:00:00Z");
    const startsAt = new Date("2026-10-06T17:00:00Z");
    expect(() => vesperaNoDiaDaMarcacao(startsAt, 1440, marcadoEm, "Brasilia")).not.toThrow();
    expect(vesperaNoDiaDaMarcacao(startsAt, 1440, marcadoEm, "Brasilia")).toBe(false);
  });
});

describe("escolherCanalDoLembrete — fora da janela de 24 h não vira \"enviado\" (#2595)", () => {
  const now = new Date("2026-10-05T12:00:00Z");
  const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * MIN).toISOString();
  const anHourAgo = new Date(now.getTime() - 60 * MIN).toISOString();
  const social = { status: "WORKING", archived_at: null, id: "canal-social", provider: CHANNEL_PROVIDER_SOCIAL, lastInboundAt: threeDaysAgo };
  const freeChannel = { status: "WORKING", archived_at: null, id: "canal-livre", provider: DEFAULT_CHANNEL_PROVIDER, lastInboundAt: null };

  it("(a) canal de hetero-restrição fora da janela: NÃO escolhe — o degrau fica pendente", () => {
    const escolha = decidirRemetenteDoLembrete([social], null, now);
    expect(escolha.canal).toBeNull();
    expect(escolha.motivo).toBe("canal_fora_da_janela_24h");
  });

  it("(a2) cliente que NUNCA escreveu neste canal também está fora da janela", () => {
    const escolha = decidirRemetenteDoLembrete([{ ...social, lastInboundAt: null }], null, now);
    expect(escolha.canal).toBeNull();
    expect(escolha.motivo).toBe("canal_fora_da_janela_24h");
  });

  it("(b) o MESMO canal com o cliente dentro da janela: envia normal", () => {
    const escolha = decidirRemetenteDoLembrete([{ ...social, lastInboundAt: anHourAgo }], null, now);
    expect(escolha.canal?.id).toBe("canal-social");
    expect(escolha.motivo).toBeNull();
  });

  it("(c) canal que pode texto livre (freeformOutsideWindow: true) segue como hoje, sem inbound registrado", () => {
    const escolha = decidirRemetenteDoLembrete([freeChannel], null, now);
    expect(escolha.canal?.id).toBe("canal-livre");
    expect(escolha.motivo).toBeNull();
  });

  it("(d) sem candidato nenhum o motivo é sem_canal — o pulo nunca é silencioso", () => {
    const escolha = decidirRemetenteDoLembrete([], null, now);
    expect(escolha.canal).toBeNull();
    expect(escolha.motivo).toBe("sem_canal");
  });

  it("o SOCIAL fora da janela cede a vez ao PRÓXIMO canal WORKING que possa", () => {
    const escolha = decidirRemetenteDoLembrete([social, freeChannel], null, now);
    expect(escolha.canal?.id).toBe("canal-livre");
    expect(escolha.motivo).toBeNull();
  });

  it("provider que a matriz não conhece não é barrado por uma regra que não existe", () => {
    expect(canalAceitaTextoLivreAgora(CHANNEL_PROVIDER_WACALLS, null, now)).toBe(true);
  });
});

describe("a rota escolhe o canal ANTES do carimbo e registra o pulo (#2595)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("a escolha vem ANTES de reminder_sent_at — fora da janela o degrau não é consumido", () => {
    const escolha = source.indexOf("const escolha = await resolverRemetenteDoLembrete");
    const carimbo = source.indexOf("reminder_sent_at: new Date()");
    expect(escolha).toBeGreaterThan(-1);
    expect(carimbo).toBeGreaterThan(-1);
    expect(escolha).toBeLessThan(carimbo);
  });

  it("o pular do motivo também vem ANTES do carimbo e usa o motivo devolvido pela escolha", () => {
    const skipAt = source.indexOf("pular(escolha.motivo)");
    const carimbo = source.indexOf("reminder_sent_at: new Date()");
    expect(skipAt).toBeGreaterThan(-1);
    expect(skipAt).toBeLessThan(carimbo);
    // And with `continue`: without it, the rest of the run would send anyway.
    expect(source.slice(skipAt, skipAt + 60)).toContain("continue");
  });

  it("registra o motivo do pulo no log estruturado do cron — nada some em silêncio", () => {
    expect(source).toContain('logger.warn("[agenda-reminder]');
    expect(source).toContain("motivo: escolha.motivo");
  });

  it("lê conversations.last_inbound_at DENTRO da organização — a janela é conta, não palpite", () => {
    const remetente = readFileSync(join(__dirname, "../../../../../lib/agenda/remetente-do-lembrete.ts"), "utf8");
    const busca = remetente.slice(remetente.indexOf('.select("channel_session_id, last_inbound_at")'));
    expect(busca.slice(0, 700)).toContain("last_inbound_at");
    expect(busca.slice(0, 700)).toContain('.eq("organization_id", org)');
    expect(busca.slice(0, 700)).toContain('.eq("contact_id", compromisso.contact_id)');
  });

  it("escolhe pela capability, sem nomear provider nenhum (invariante 1 da doutrina)", () => {
    expect(readFileSync(join(__dirname, "../../../../../lib/agenda/remetente-do-lembrete.ts"), "utf8")).toContain("canalAceitaTextoLivreAgora");
    for (const provider of PROVIDERS_DE_MENSAGEM) expect(source).not.toContain(`"${provider}"`);
  });
});

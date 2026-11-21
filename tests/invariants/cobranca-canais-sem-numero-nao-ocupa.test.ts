import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { assinar, chaveDeCobranca, criarOrg, criarPlano, erroDe, uuid } from "./cobranca-helpers";

const P = "c0b00008-0000-4000-8000";
const org = (n: number) => uuid(P, n);
const canal = (n: number) => uuid(P, 100 + n);
const PLANO_1 = uuid(P, 901);

type Estado = "STARTING" | "SCAN_QR_CODE" | "WORKING" | "STOPPED" | "FAILED";

function insercaoDeCanal(
  id: string,
  orgId: string,
  opcoes: { estado?: Estado; telefone?: string | null; provider?: "waha" | "wacalls" } = {},
): string {
  const sufixo = id.slice(-12);
  if (opcoes.provider === "wacalls") {
    return `insert into public.channel_sessions
      (id, organization_id, provider, wacalls_session_id, webhook_secret_encrypted, status)
      values ('${id}', '${orgId}', 'wacalls', 'wac-${sufixo}', '\\x00'::bytea, '${opcoes.estado ?? "STARTING"}')`;
  }
  const telefone = opcoes.telefone ?? null;
  return `insert into public.channel_sessions
    (id, organization_id, waha_session_name, webhook_secret_encrypted, status, phone_number)
    values ('${id}', '${orgId}', 'cob-${sufixo}', '\\x00'::bytea, '${opcoes.estado ?? "STARTING"}',
            ${telefone === null ? "null" : `'${telefone}'`})`;
}

/** Quantas linhas a régua NOVA considera ocupantes — a leitura que a tela faz. */
function ocupadas(orgId: string): number {
  return Number(
    sql(`select count(*) from public.channel_sessions
          where organization_id = '${orgId}'
            and archived_at is null
            and provider <> 'wacalls'
            and (phone_number is not null or status not in ('FAILED', 'STOPPED'));`),
  );
}

beforeAll(() => {
  criarPlano({ id: PLANO_1, nome: "Um número conectado", maxCanais: 1 });
  for (let n = 1; n <= 8; n++) criarOrg(org(n), `cob-sem-numero-${n}`);
  chaveDeCobranca("ligado");
});

describe("inv. 6b — quem ocupa a vaga de número do plano (#3416)", () => {
  it("⭐ FAILED sem número (o QR que expirou) não ocupa: o número real seguinte entra", () => {
    assinar(org(1), PLANO_1);
    // O caminho medido da issue: QR aberto, ninguém leu, o transporte desistiu.
    sql(`${insercaoDeCanal(canal(1), org(1), { estado: "FAILED", telefone: null })};`);
    expect(ocupadas(org(1))).toBe(0);
    // A conexão do número REAL seguinte. Antes do conserto: PT402
    // "limite_do_plano:canais:1", com a vaga presa na sessão que nunca pareou.
    expect(erroDe(`${insercaoDeCanal(canal(2), org(1), { estado: "STARTING" })};`)).toBe("");
    // ...e a vaga que ela reservou é real: o teto continua valendo a partir dela.
    expect(erroDe(`${insercaoDeCanal(canal(3), org(1), { estado: "WORKING", telefone: "5511900000003" })};`))
      .toContain("limite_do_plano:canais:1");
  });

  it("⭐ CONTROLE: FAILED COM número continua ocupando — a queda não devolve o slot", () => {
    assinar(org(2), PLANO_1);
    // Número pareado que caiu: é número ocupado, o plano é cobrado por ele.
    sql(`${insercaoDeCanal(canal(4), org(2), { estado: "FAILED", telefone: "5511900000004" })};`);
    expect(ocupadas(org(2))).toBe(1);
    const e = erroDe(`${insercaoDeCanal(canal(5), org(2), { estado: "WORKING", telefone: "5511900000005" })};`);
    expect(e).toContain("PT402");
    expect(e).toContain("limite_do_plano:canais:1");
  });

  it("CONTROLE: CONNECTED ocupa — e WORKING sem número também (espelho atrasado não libera vaga)", () => {
    assinar(org(3), PLANO_1);
    sql(`${insercaoDeCanal(canal(6), org(3), { estado: "WORKING", telefone: "5511900000006" })};`);
    expect(erroDe(`${insercaoDeCanal(canal(7), org(3), { estado: "WORKING", telefone: "5511900000007" })};`))
      .toContain("PT402");

    assinar(org(4), PLANO_1);
    sql(`${insercaoDeCanal(canal(8), org(4), { estado: "WORKING", telefone: null })};`);
    expect(ocupadas(org(4))).toBe(1);
    expect(erroDe(`${insercaoDeCanal(canal(9), org(4), { estado: "STARTING" })};`)).toContain("PT402");
  });

  it("conexão em curso (STARTING/SCAN_QR_CODE) reserva a vaga — sem isso o teto sumiria no pareamento", () => {
    assinar(org(5), PLANO_1);
    sql(`${insercaoDeCanal(canal(10), org(5), { estado: "SCAN_QR_CODE", telefone: null })};`);
    expect(ocupadas(org(5))).toBe(1);
    expect(erroDe(`${insercaoDeCanal(canal(11), org(5), { estado: "STARTING" })};`)).toContain("PT402");
  });

  it("org já no teto: a linha morta e sem número não é recusada (não se cobra vaga que não se ocupa)", () => {
    assinar(org(6), PLANO_1);
    sql(`${insercaoDeCanal(canal(12), org(6), { estado: "WORKING", telefone: "5511900000012" })};`);
    // É o espelho de status chegando pelo webhook (`lib/waha/ingest.ts`) numa org
    // cheia: antes do conserto o ingest levantava PT402 e o espelho congelava.
    expect(erroDe(`${insercaoDeCanal(canal(13), org(6), { estado: "FAILED", telefone: null })};`)).toBe("");
    expect(ocupadas(org(6))).toBe(1);
    expect(erroDe(`${insercaoDeCanal(canal(14), org(6), { estado: "STOPPED", telefone: null })};`)).toBe("");
    expect(erroDe(`${insercaoDeCanal(canal(15), org(6), { estado: "WORKING", telefone: "5511900000015" })};`))
      .toContain("PT402");
  });

  it("sessão que PERDE o número em FAILED libera a vaga; `wacalls` e arquivada seguem fora", () => {
    assinar(org(7), PLANO_1);
    sql(`${insercaoDeCanal(canal(16), org(7), { estado: "WORKING", telefone: "5511900000016" })};`);
    expect(erroDe(`${insercaoDeCanal(canal(17), org(7), { estado: "STARTING" })};`)).toContain("PT402");
    sql(`update public.channel_sessions set phone_number = null, status = 'FAILED' where id = '${canal(16)}';`);
    expect(ocupadas(org(7))).toBe(0);
    expect(erroDe(`${insercaoDeCanal(canal(18), org(7), { estado: "STARTING" })};`)).toBe("");
  });

  it("a exceção `wacalls` e o arquivamento continuam valendo para a linha morta sem número", () => {
    assinar(org(8), PLANO_1);
    expect(erroDe(`${insercaoDeCanal(canal(19), org(8), { estado: "FAILED", provider: "wacalls" })};`)).toBe("");
    sql(`${insercaoDeCanal(canal(20), org(8), { estado: "WORKING", telefone: "5511900000020" })};`);
    sql(`update public.channel_sessions set archived_at = now() where id = '${canal(20)}';`);
    expect(erroDe(`${insercaoDeCanal(canal(21), org(8), { estado: "WORKING", telefone: "5511900000021" })};`)).toBe("");
    expect(ocupadas(org(8))).toBe(1);
  });
});

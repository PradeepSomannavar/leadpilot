import { createCipheriv, randomBytes } from "node:crypto";

import { type Context, assertNoError } from "../semear-demonstracao";

const id = (n: number) => `de100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LABELS = ["Sistema de agendamentos", "Cadastro de convênios"];

const bytea = (b: Buffer) => `\\x${b.toString("hex")}`;
function encrypt(password: string) {
  const key = Buffer.from(process.env.AI_CRED_AES_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("dados-externos: AI_CRED_AES_KEY ausente ou sem 32 bytes (o .env.e2e tem)");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([c.update(password, "utf8"), c.final()]);
  return { password_encrypted: bytea(encrypted), password_iv: bytea(iv), password_tag: bytea(c.getAuthTag()) };
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  assertNoError(
    await db.from("platform_config").upsert(
      { chave: "MODULO_BANCO_EXTERNO", valor: "ligado", eh_segredo: false, semeado_do_env: false, updated_by: person.helena },
      { onConflict: "chave" },
    ),
    "ligar o módulo Banco de dados externo",
  );

  assertNoError(await db.from("external_db_connections").delete().eq("organization_id", org).in("id", [id(1), id(2)]), "limpar conexões");
  assertNoError(await db.from("external_db_connections").delete().eq("organization_id", org).in("label", LABELS), "limpar conexões por nome");

  assertNoError(
    await db.from("external_db_connections").insert([
      {
        id: id(1), organization_id: org, db_type: "postgres", label: "Sistema de agendamentos",
        host: "192.168.0.50", port: 5432, database_name: "agenda", username: "crm_leitura", ...encrypt("Agenda#Leitura2026"),
        ssl_mode: "require", enabled: true, source_mode: "list", sources: [], created_by: person.helena,
      },
      {
        id: id(2), organization_id: org, db_type: "mysql", label: "Cadastro de convênios",
        host: "192.168.0.60", port: 3306, database_name: "convenios", username: "crm_leitura", ...encrypt("Convenios#Leitura2026"),
        ssl_mode: "require", enabled: false, source_mode: "list", created_by: person.helena,
        customer_key_kind: "phone", customer_key_column: "telefone",
        sources: [
          { schema: "convenios", tabela: "planos_pacientes", colunas: ["telefone", "convenio", "plano", "validade_carteirinha"], descricao: "Convênio e plano de cada paciente, com a validade da carteirinha" },
          { schema: "convenios", tabela: "guias_autorizadas", colunas: ["telefone", "convenio", "procedimento", "situacao"], descricao: "Guias pedidas ao convênio e se já foram autorizadas" },
        ],
      },
    ]),
    "conexões de exemplo",
  );
}

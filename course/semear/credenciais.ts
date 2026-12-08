import { createCipheriv, randomBytes } from "node:crypto";

import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const credentialId =(n: number) => `d1140000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = 24 * 60;

const bytea = (b: Buffer) => `\\x${b.toString("hex")}`;
function encrypted(key: string) {
  const secret = Buffer.from(process.env.AI_CRED_AES_KEY ?? "", "base64");
  if (secret.length !== 32) throw new Error("credenciais: AI_CRED_AES_KEY ausente ou sem 32 bytes (o .env.e2e tem)");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secret, iv);
  const ct = Buffer.concat([c.update(key, "utf8"), c.final()]);
  return {
    api_key_encrypted: bytea(ct),
    api_key_iv: bytea(iv),
    api_key_tag: bytea(c.getAuthTag()),
    api_key_last4: key.slice(-4),
  };
}

export async function clear(c: Context) {
  assertNoError(
    await c.db.from("ai_provider_credentials").delete().eq("organization_id", c.org).in("id", [1, 2, 3].map(credentialId)),
    "limpar as chaves do curso",
  );
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  await clear(c);

  const KEYS = [
    {
      n: 1,
      provider: "custom",
      label: "Chave principal",
      chave: "sk-cursoBemViver-principal-nao-vale-7Kq2",
      base_url: "https://ia.clinicabemviver.com.br/v1",
      criada: timeAgo(40 * DAY),
      validated_at: timeAgo(40 * DAY - 1),
      validation_error: null,
      models_available: ["gpt-4o-mini", "gpt-4o", "llama-3.1-70b-instruct"],
    },
    {
      n: 2,
      provider: "requesty",
      label: "Chave antiga da recepção",
      chave: "rqsty-cursoBemViver-antiga-nao-vale-Rx8m",
      base_url: null,
      criada: timeAgo(200 * DAY),
      validated_at: null,
      validation_error: "auth_failed_401",
      models_available: null,
    },
    {
      n: 3,
      provider: "deepseek",
      label: "Chave de testes",
      chave: "sk-cursoBemViver-testes-nao-vale-d41f",
      base_url: null,
      criada: timeAgo(3 * DAY),
      validated_at: null,
      validation_error: null,
      models_available: null,
    },
  ];

  assertNoError(
    await db.from("ai_provider_credentials").insert(
      KEYS.map((k) => ({
        id: credentialId(k.n),
        organization_id: org,
        provider: k.provider,
        label: demo(k.label),
        ...encrypted(k.chave),
        base_url: k.base_url,
        validated_at: k.validated_at,
        validation_error: k.validation_error,
        models_available: k.models_available,
        is_active: true,
        created_by: person.helena,
        created_at: k.criada,
        updated_at: k.criada,
      })),
    ),
    "chaves do curso",
  );
}

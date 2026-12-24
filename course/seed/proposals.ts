import { type Context, assertNoError } from "../seed-demo";

export async function seed(c: Context) {
  const { db, pessoa: person } = c;
  assertNoError(
    await db.from("platform_config").upsert(
      { key: "MODULE_PROPOSALS", value: "enabled", is_secret: false, seeded_from_env: false, updated_by: person.helena },
      { onConflict: "key" },
    ),
    "ligar o módulo Propostas",
  );
}

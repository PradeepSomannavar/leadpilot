import { type Context, timeAgo, assertNoError } from "../seed-demo";

export async function seed(c: Context) {
  assertNoError(
    await c.db.from("installed_modules").upsert(
      {
        module: "finance",
        status: "active",
        installed_at: timeAgo(3 * 24 * 60),
        installed_by: c.pessoa.helena,
        reapplied_at: timeAgo(3 * 24 * 60),
        suspension_reason: null,
      },
      { onConflict: "module" },
    ),
    "módulo Comandas instalado",
  );
}

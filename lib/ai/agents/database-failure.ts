


const UNAVAILABLE_SQLSTATE = /^(08|40|53|57|58)[0-9A-Z]{3}$/;


const DATABASE_MESSAGES: readonly RegExp[] = [

  /query read timeout/i,

  /connection terminated/i,
  /terminating connection due to administrator command/i,
  /the database system is (starting up|shutting down|in recovery mode)/i,
  /cannot connect now/i,

  /too many clients already/i,
  /timeout exceeded when trying to connect/i,

  /supabase_db_url ausente/i,
];


export function isDatabaseFailure(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "string" && UNAVAILABLE_SQLSTATE.test(code.trim())) {
    return true;
  }

  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (message === "") return false;

  return DATABASE_MESSAGES.some((defaultValue) => defaultValue.test(message));
}

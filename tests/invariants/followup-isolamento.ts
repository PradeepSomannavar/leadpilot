import type pg from "pg";

export async function isolarFixtureDeFollowup(pool: pg.Pool): Promise<void> {
  await pool.query(`delete from followup_enrollments`);
  await pool.query(`delete from agent_inbox_items where kind = 'followup_dead'`);
}

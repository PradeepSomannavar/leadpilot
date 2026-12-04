import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { loadChannelKnobs } from "@/lib/agent-engine/pacing/store";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 2,
});
afterAll(() => pool.end());

const lisbon = { org: randomUUID(), canal: randomUUID() };
const withKnobs = { org: randomUUID(), canal: randomUUID() };
const timezoneInvalido = { org: randomUUID(), canal: randomUUID() };

async function seed(pair: { org: string; canal: string }, timezone: string) {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name, timezone) values ($1::uuid, $1::text, 'Janela', 'Janela', $2)`,
    [pair.org, timezone],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
     values ($1::uuid, $2, $1::text, '\\x00')`,
    [pair.canal, pair.org],
  );
}

beforeAll(async () => {
  await seed(lisbon, "Europe/Lisbon");
  await seed(withKnobs, "Europe/Lisbon");
  await seed(timezoneInvalido, "Europe/Lisboa");
  await pool.query(
    `insert into channel_knobs (organization_id, channel_session_id, timezone, window_start_hour,
                                warmup_daily_caps, number_activated_at)
     values ($1, $2, 'Asia/Tokyo', 9, '[{"minAgeDays":0,"cap":null}]', '2026-01-01T00:00:00Z')`,
    [withKnobs.org, withKnobs.canal],
  );
});

describe("the window spindle, read from the bench", () => {
  it("number without line in channel_knobs: worth the organization time zone", async () => {
    const { knobs, numberActivatedAt } = await loadChannelKnobs(pool, lisbon.org, lisbon.canal);
    expect(knobs.timezone).toBe("Europe/Lisbon");

    expect({ ...knobs, timezone: PACING_DEFAULTS.timezone }).toEqual(PACING_DEFAULTS);
    expect(numberActivatedAt).toBeNull();
  });

  it("number with its own time zone: that of the number wins, and the rest of the line is read", async () => {
    const { knobs, numberActivatedAt } = await loadChannelKnobs(pool, withKnobs.org, withKnobs.canal);
    expect(knobs.timezone).toBe("Asia/Tokyo");
    expect(knobs.windowStartHour).toBe(9);
    expect(knobs.warmupDailyCaps).toEqual([{ minAgeDays: 0, cap: null }]);
    expect(new Date(numberActivatedAt as Date).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("organization zone that Intl refuses: falls into standard, does not drop shipping", async () => {
    const { knobs } = await loadChannelKnobs(pool, timezoneInvalido.org, timezoneInvalido.canal);
    expect(knobs.timezone).toBe(PACING_DEFAULTS.timezone);
  });

  it("the number of an organization read with the id of ANOTHER does not bring its knobs", async () => {


    const { knobs } = await loadChannelKnobs(pool, lisbon.org, withKnobs.canal);
    expect(knobs.timezone).toBe("Europe/Lisbon");
    expect(knobs.windowStartHour).toBe(PACING_DEFAULTS.windowStartHour);
  });
});

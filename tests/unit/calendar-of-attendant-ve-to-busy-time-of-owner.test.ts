import { describe, expect, it } from "vitest";

import { blockRatio } from "@/lib/calendar/grade-interativa";
import { readExternalBusyTimes } from "@/lib/calendar/external-busy-time";

const ORG = "org-1";
const OWNER = "u-dona";
const ATTENDANT = "u-atendente";

const OWNER_THAT_FAILURE = "u-quebrado";

const CROP = {
  organizationId: ORG,
  de: "2026-09-16T12:00:00.000Z",
  ate: "2026-09-16T18:00:00.000Z",
};


type RowOfConnection = {
  starts_at: string;
  ends_at: string;
  transparency?: string | null;
  status?: string | null;

  dono: string;
};

const COMMITMENT_OF_OWNER: RowOfConnection = {
  starts_at: "2026-09-16T14:00:00.000Z",
  ends_at: "2026-09-16T15:00:00.000Z",
  dono: OWNER,
};


const FREE_OF_OWNER: RowOfConnection = {
  starts_at: "2026-09-16T15:00:00.000Z",
  ends_at: "2026-09-16T16:00:00.000Z",
  transparency: "transparent",
  dono: OWNER,
};

const COMMITMENT_OF_ATTENDANT: RowOfConnection = {
  starts_at: "2026-09-16T16:00:00.000Z",
  ends_at: "2026-09-16T17:00:00.000Z",
  dono: ATTENDANT,
};

const ROWS = [COMMITMENT_OF_OWNER, FREE_OF_OWNER, COMMITMENT_OF_ATTENDANT];

function customerWithRls(whoLooks: string) {
  const froms: string[] = [];
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];

  const columns = (row: RowOfConnection) => ({
    id: `conexao:${row.dono}:${row.starts_at}`,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    transparency: row.transparency ?? null,
    status: row.status ?? null,
    calendar_connections: { user_id: row.dono },
  });


  const chainableWith = (visible: Array<Record<string, unknown>>) => {
    const chainable: Record<string, unknown> = new Proxy(
      {},
      {
        get: (target, property) => {
          if (property === "then") {
            return (resolves: (value: unknown) => unknown) =>
              resolves({ data: visible, error: null });
          }
          return () => chainable;
        },
      },
    );
    return chainable;
  };

  const customer = {
    from(table: string) {
      froms.push(table);

      const visible =
        table === "calendar_selected_external_events"
          ? ROWS.filter((row) => row.dono === whoLooks).map(columns)
          : [];
      return chainableWith(visible);
    },
    async rpc(name: string, args: Record<string, unknown>) {
      rpcs.push({ nome: name, args });
      const owner = args.p_owner;
      if (owner === OWNER_THAT_FAILURE) {
        return { data: null, error: { message: "permission denied (falsificado)" } };
      }
      return {
        data: ROWS.filter((row) => row.dono === owner).map(columns),
        error: null,
      };
    },
  };

  return { cliente: customer, froms, rpcs };
}

const howCustomer = (falseValue: ReturnType<typeof customerWithRls>["cliente"]) =>
  falseValue as unknown as Parameters<typeof readExternalBusyTimes>[0];

type Blocks = Awaited<ReturnType<typeof readExternalBusyTimes>>["blocos"];


function sliceBusy(blocks: Blocks, start: string, end: string): boolean {
  const ofValue = new Date(start).getTime();
  const until = new Date(end).getTime();
  return blocks.some(
    (block) => new Date(block.iniciaEm).getTime() < until && new Date(block.terminaEm).getTime() > ofValue,
  );
}

describe("readOcupacaoExterna — the owner's occupation reaches those who are not owners", () => {
  it("the Attendant receives the owner's commitment, and nothing is read by the session", async () => {
    const falseValue = customerWithRls(ATTENDANT);

    const reading = await readExternalBusyTimes(howCustomer(falseValue.cliente), CROP, [
      OWNER,
      ATTENDANT,
    ]);

    expect(reading.erro).toBeNull();
    expect(reading.blocos).toEqual([
      {
        id: `${OWNER}:2026-09-16T14:00:00.000Z:2026-09-16T15:00:00.000Z`,
        donoId: OWNER,
        iniciaEm: "2026-09-16T14:00:00.000Z",
        terminaEm: "2026-09-16T15:00:00.000Z",
      },
      {
        id: `${ATTENDANT}:2026-09-16T16:00:00.000Z:2026-09-16T17:00:00.000Z`,
        donoId: ATTENDANT,
        iniciaEm: "2026-09-16T16:00:00.000Z",
        terminaEm: "2026-09-16T17:00:00.000Z",
      },
    ]);


    expect(falseValue.froms).toEqual([]);


    expect(falseValue.rpcs).toEqual([
      {
        nome: "fn_calendar_owner_google_busy_time",
        args: { p_org: ORG, p_owner: OWNER, p_de: CROP.de, p_ate: CROP.ate },
      },
      {
        nome: "fn_calendar_owner_google_busy_time",
        args: { p_org: ORG, p_owner: ATTENDANT, p_de: CROP.de, p_ate: CROP.ate },
      },
    ]);
  });

  it("Google's 'transparent' commitment does not take up the share", async () => {
    const falseValue = customerWithRls(ATTENDANT);

    const reading = await readExternalBusyTimes(howCustomer(falseValue.cliente), CROP, [OWNER]);

    expect(reading.blocos.map((block) => block.donoId)).toEqual([OWNER]);

    expect(
      sliceBusy(reading.blocos, "2026-09-16T15:30:00.000Z", "2026-09-16T15:45:00.000Z"),
    ).toBe(false);
    expect(
      sliceBusy(reading.blocos, "2026-09-16T14:30:00.000Z", "2026-09-16T14:45:00.000Z"),
    ).toBe(true);
  });

  it("no owner on the list, no one is asked and nothing is invented", async () => {
    const falseValue = customerWithRls(ATTENDANT);

    const reading = await readExternalBusyTimes(howCustomer(falseValue.cliente), CROP, []);

    expect(reading).toEqual({ blocos: [], erro: null });
    expect(falseValue.rpcs).toEqual([]);
    expect(falseValue.froms).toEqual([]);
  });

  it("the failure of one owner does not erase the occupancy of others, and is reported", async () => {
    const falseValue = customerWithRls(ATTENDANT);

    const reading = await readExternalBusyTimes(howCustomer(falseValue.cliente), CROP, [
      OWNER,
      OWNER_THAT_FAILURE,
    ]);

    expect(reading.erro).toContain("permission denied");
    expect(reading.blocos.map((block) => block.donoId)).toEqual([OWNER]);
  });
});

describe("the lock phrase distinguishes 'busy' from 'off the clock'", () => {
  it("with the owner's commitment in sight, the phrase is busy — what the issue charges", async () => {
    const falseValue = customerWithRls(ATTENDANT);
    const reading = await readExternalBusyTimes(howCustomer(falseValue.cliente), CROP, [OWNER]);


    const busy = sliceBusy(
      reading.blocos,
      "2026-09-16T14:30:00.000Z",
      "2026-09-16T14:45:00.000Z",
    );

    expect(busy).toBe(true);
    const reason = blockRatio({ motivo: null, ocupado: busy, passado: false });
    expect(reason).toBe("there's already an appointment at this time");

    expect(reason).not.toBe("outside the hours you published");
  });

  it("with no occupation read (the defect state), the same call produces the journey phrase", async () => {
    const falseValue = customerWithRls(ATTENDANT);

    const reading = await readExternalBusyTimes(howCustomer(falseValue.cliente), CROP, []);

    const busy = sliceBusy(
      reading.blocos,
      "2026-09-16T14:30:00.000Z",
      "2026-09-16T14:45:00.000Z",
    );

    expect(busy).toBe(false);
    expect(blockRatio({ motivo: null, ocupado: busy, passado: false })).toBe(
      "outside the hours you published",
    );
  });
});

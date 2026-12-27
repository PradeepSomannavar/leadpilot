import { describe, expect, it } from "vitest";

import { RUN_STALE_AFTER_MS, isSuccessfulVersionAlreadyInstalled } from "@/lib/system/update-run";

const END = "2026-09-01T12:00:00.000Z";


const RUN = { status: "success", to_version: "1.32.0" };


const HOST_CONFIRMED_BY_LAST = "2026-08-20T09:00:00.000Z";


const INSIDE_OF_VALIDITY = new Date(Date.parse(END) + 60_000);


const PAST_VALIDITY = new Date(Date.parse(END) + RUN_STALE_AFTER_MS + 1_000);

describe("the screen does not state as installed a version that the host has not confirmed", () => {
  it("host silent beyond the deadline: the run version stops speaking for the on-air version", () => {
    expect(isSuccessfulVersionAlreadyInstalled(HOST_CONFIRMED_BY_LAST, END, RUN, PAST_VALIDITY)).toBe(false);
  });

  it("silent host, but within the deadline: the screen knows it is finished — without stating the new version", () => {


    expect(isSuccessfulVersionAlreadyInstalled(HOST_CONFIRMED_BY_LAST, END, RUN, INSIDE_OF_VALIDITY)).toBe(true);
  });

  it("the border is closed: at the last moment of validity the run still meets", () => {
    const limit = new Date(Date.parse(END) + RUN_STALE_AFTER_MS);
    expect(isSuccessfulVersionAlreadyInstalled(HOST_CONFIRMED_BY_LAST, END, RUN, limit)).toBe(true);
  });

  it("host confirmed run's `to_version`: the affirmed version becomes his", () => {
    expect(isSuccessfulVersionAlreadyInstalled("2026-09-01T12:05:00.000Z", END, RUN, INSIDE_OF_VALIDITY)).toBe(false);
  });

  it("host confirmed, but ANOTHER version (the container was in the old one) also expires", () => {


    expect(isSuccessfulVersionAlreadyInstalled("2026-09-01T12:05:00.000Z", END, RUN, PAST_VALIDITY)).toBe(false);
  });

  it("no heartbeat ever: absence of confirmation is not confirmation", () => {
    expect(isSuccessfulVersionAlreadyInstalled(null, END, RUN, PAST_VALIDITY)).toBe(false);
  });
});

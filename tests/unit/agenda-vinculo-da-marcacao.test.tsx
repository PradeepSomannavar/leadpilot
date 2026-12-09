import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { NO_LINK, useBookingLink } from "@/lib/calendar/vinculo-da-marcacao";

const CUSTOMER = { contact: "c-da-conversa", conversation: "conv-1" };
const OTHER = { contact: "c-escolhido-a-mao", conversation: "" };

describe("the marking panel and the customer it shows", () => {
  it("CONTROL: without a route and without a choice, it is born empty — it is the neutral state", () => {
    const { result } = renderHook(() => useBookingLink());
    expect(result.current.vinculo).toEqual(NO_LINK);
  });

  it("⛔ (a) WITHOUT context in the route, opening does not bring the customer from the previous time", () => {
    const { result } = renderHook(() => useBookingLink());

    act(() => result.current.escolher(OTHER));
    expect(result.current.vinculo).toEqual(OTHER);

    act(() => result.current.reiniciar());
    expect(result.current.vinculo).toEqual(NO_LINK);
  });

  it("⛔ (b) COMING FROM THE INBOX, the customer survives closing the panel and reopening", () => {
    const { result } = renderHook(() => useBookingLink());
    let openedAlone = false;
    act(() => {
      openedAlone = result.current.registrarRota(CUSTOMER);
    });
    expect(openedAlone).toBe(true);
    expect(result.current.vinculo).toEqual(CUSTOMER);

    act(() => result.current.reiniciar());
    expect(result.current.vinculo).toEqual(CUSTOMER);
    act(() => result.current.reiniciar());
    expect(result.current.vinculo).toEqual(CUSTOMER);
  });

  it("⛔ (c) REPORTED DEFECT: going to the Agenda via the menu deletes the customer from the conversation", () => {
    const { result } = renderHook(() => useBookingLink());
    act(() => {
      result.current.registrarRota(CUSTOMER);
    });
    let openedAlone = true;
    act(() => {
      openedAlone = result.current.registrarRota(NO_LINK);
    });

    expect(openedAlone).toBe(false);
    act(() => result.current.reiniciar());
    expect(result.current.vinculo).toEqual(NO_LINK);
  });

  it("the route losing context does not erase what is being filled in", () => {


    const { result } = renderHook(() => useBookingLink());
    act(() => result.current.escolher(OTHER));
    act(() => {
      result.current.registrarRota(NO_LINK);
    });
    expect(result.current.vinculo).toEqual(OTHER);
  });

  it("what the route brings WIN what’s left — arriving via Inbox changes the customer", () => {
    const { result } = renderHook(() => useBookingLink());
    act(() => result.current.escolher(OTHER));
    act(() => {
      result.current.registrarRota(CUSTOMER);
    });
    expect(result.current.vinculo).toEqual(CUSTOMER);
  });
});

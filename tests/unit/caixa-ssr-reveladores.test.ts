import { describe, expect, it } from "vitest";

import { caixasSemRevelador } from "../e2e/helpers/caixa-ssr";

const RS_MEASURED = '$RS("S:1","P:1")';
const RC_MEASURED = '$RC("B:0","S:0")';

describe("caixasSemRevelador", () => {
  it("the document measured in CI has no orphan box: $RC and $RS drain", () => {
    expect(caixasSemRevelador(["S:0", "S:1"], [RS_MEASURED, RC_MEASURED])).toEqual([]);
  });

  it("without $RS, the segment box is orphaned", () => {
    expect(caixasSemRevelador(["S:0", "S:1"], [RC_MEASURED])).toEqual(["S:1"]);
  });

  it("$RR (boundary with stylesheets) also drains", () => {
    expect(caixasSemRevelador(["S:2"], ['$RR("B:2","S:2",[["/_next/a.css","high"]])'])).toEqual([]);
  });

  it("S:1 is not confused with S:10", () => {
    expect(caixasSemRevelador(["S:1", "S:10"], ['$RC("B:10","S:10")'])).toEqual(["S:1"]);
  });

  it("id mentioned outside of revealing does not count", () => {
    expect(caixasSemRevelador(["S:0"], ['self.__next_f.push([1,"\\"S:0\\""])'])).toEqual(["S:0"]);
  });
});

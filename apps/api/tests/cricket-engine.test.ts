import { describe, expect, it } from "vitest";
import {
  applyDeliveryToInningsState,
  calculateOversString,
  calculateRunRate,
  isLegalExtraType,
} from "../src/services/cricket-engine.js";

describe("Cricket Engine", () => {
  it("counts legal balls and formats overs accurately", () => {
    expect(calculateOversString(0)).toBe("0.0");
    expect(calculateOversString(1)).toBe("0.1");
    expect(calculateOversString(5)).toBe("0.5");
    expect(calculateOversString(6)).toBe("1.0");
    expect(calculateOversString(7)).toBe("1.1");
    expect(calculateOversString(120)).toBe("20.0");
  });

  it("does not count wides and no-balls as legal deliveries", () => {
    expect(isLegalExtraType("NONE")).toBe(true);
    expect(isLegalExtraType("BYE")).toBe(true);
    expect(isLegalExtraType("LEG_BYE")).toBe(true);
    expect(isLegalExtraType("WIDE")).toBe(false);
    expect(isLegalExtraType("NO_BALL")).toBe(false);

    const afterWide = applyDeliveryToInningsState(
      { runs: 10, wickets: 0, legalBalls: 5, totalOvers: 20, targetRuns: null },
      { batterRuns: 0, extraRuns: 1, extraType: "WIDE", isWicket: false },
    );
    expect(afterWide.isLegalDelivery).toBe(false);
    expect(afterWide.legalBalls).toBe(5);
    expect(afterWide.overs).toBe("0.5");
    expect(afterWide.runs).toBe(11);
    expect(afterWide.totalRuns).toBe(1);

    const afterNoBall = applyDeliveryToInningsState(
      { runs: 11, wickets: 0, legalBalls: 5, totalOvers: 20, targetRuns: null },
      { batterRuns: 4, extraRuns: 1, extraType: "NO_BALL", isWicket: false },
    );
    expect(afterNoBall.isLegalDelivery).toBe(false);
    expect(afterNoBall.legalBalls).toBe(5);
    expect(afterNoBall.overs).toBe("0.5");
    expect(afterNoBall.runs).toBe(16);
    expect(afterNoBall.totalRuns).toBe(5);
  });

  it("updates runs, wickets, overs, run rate, and completion state", () => {
    const afterSix = applyDeliveryToInningsState(
      { runs: 18, wickets: 1, legalBalls: 5, totalOvers: 20, targetRuns: null },
      { batterRuns: 6, extraRuns: 0, extraType: "NONE", isWicket: false },
    );
    expect(afterSix.isLegalDelivery).toBe(true);
    expect(afterSix.legalBalls).toBe(6);
    expect(afterSix.overs).toBe("1.0");
    expect(afterSix.runs).toBe(24);
    expect(afterSix.runRate).toBe(24);
    expect(afterSix.isCompleted).toBe(false);

    const afterTenthWicket = applyDeliveryToInningsState(
      { runs: 140, wickets: 9, legalBalls: 100, totalOvers: 20, targetRuns: null },
      { batterRuns: 0, extraRuns: 0, extraType: "NONE", isWicket: true },
    );
    expect(afterTenthWicket.wickets).toBe(10);
    expect(afterTenthWicket.isCompleted).toBe(true);
    expect(calculateRunRate(0, 0)).toBe(0);
  });
});

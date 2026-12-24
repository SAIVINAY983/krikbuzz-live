import { describe, expect, it } from "vitest";
import {
  applyDeliveryToInningsState,
  calculateOversString,
  calculateRunRate,
  generateRealisticDeliveryOutcome,
  isLegalExtraType,
  resolveActiveBattersFromCycleBalls,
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

  it("handles BYE, LEG_BYE, NO_BALL with boundaries, 120 legal balls, and target chase via extras", () => {
    const afterBye = applyDeliveryToInningsState(
      { runs: 20, wickets: 0, legalBalls: 5, totalOvers: 20, targetRuns: null },
      { batterRuns: 0, extraRuns: 1, extraType: "BYE", isWicket: false },
    );
    expect(afterBye.isLegalDelivery).toBe(true);
    expect(afterBye.legalBalls).toBe(6);
    expect(afterBye.overs).toBe("1.0");
    expect(afterBye.runs).toBe(21);

    const afterLegBye = applyDeliveryToInningsState(
      { runs: 21, wickets: 0, legalBalls: 6, totalOvers: 20, targetRuns: null },
      { batterRuns: 0, extraRuns: 2, extraType: "LEG_BYE", isWicket: false },
    );
    expect(afterLegBye.isLegalDelivery).toBe(true);
    expect(afterLegBye.legalBalls).toBe(7);
    expect(afterLegBye.runs).toBe(23);

    const afterNoBallSix = applyDeliveryToInningsState(
      { runs: 23, wickets: 0, legalBalls: 7, totalOvers: 20, targetRuns: null },
      { batterRuns: 6, extraRuns: 1, extraType: "NO_BALL", isWicket: false },
    );
    expect(afterNoBallSix.isLegalDelivery).toBe(false);
    expect(afterNoBallSix.legalBalls).toBe(7);
    expect(afterNoBallSix.runs).toBe(30);
    expect(afterNoBallSix.totalRuns).toBe(7);

    const after120Balls = applyDeliveryToInningsState(
      { runs: 165, wickets: 4, legalBalls: 119, totalOvers: 20, targetRuns: null },
      { batterRuns: 1, extraRuns: 0, extraType: "NONE", isWicket: false },
    );
    expect(after120Balls.overs).toBe("20.0");
    expect(after120Balls.isCompleted).toBe(true);

    const chaseViaWide = applyDeliveryToInningsState(
      { runs: 150, wickets: 3, legalBalls: 95, totalOvers: 20, targetRuns: 151 },
      { batterRuns: 0, extraRuns: 1, extraType: "WIDE", isWicket: false },
    );
    expect(chaseViaWide.legalBalls).toBe(95);
    expect(chaseViaWide.runs).toBe(151);
    expect(chaseViaWide.isCompleted).toBe(true);

    const chaseViaNoBall = applyDeliveryToInningsState(
      { runs: 149, wickets: 3, legalBalls: 95, totalOvers: 20, targetRuns: 151 },
      { batterRuns: 1, extraRuns: 1, extraType: "NO_BALL", isWicket: false },
    );
    expect(chaseViaNoBall.legalBalls).toBe(95);
    expect(chaseViaNoBall.runs).toBe(151);
    expect(chaseViaNoBall.isCompleted).toBe(true);
  });

  it("rotates strike on odd runs, over completion, byes/leg-byes, and dismissals", () => {
    // Start: R. Sharma (striker), Y. Jaiswal (non-striker)
    expect(resolveActiveBattersFromCycleBalls("IND", [])).toEqual({
      strikerName: "R. Sharma",
      nonStrikerName: "Y. Jaiswal",
    });

    // 1 run -> strike rotates to Y. Jaiswal
    expect(
      resolveActiveBattersFromCycleBalls("IND", [
        { batterRuns: 1, extraRuns: 0, extraType: "NONE", isWicket: false, dismissedPlayer: null, isLegalDelivery: true },
      ]),
    ).toEqual({
      strikerName: "Y. Jaiswal",
      nonStrikerName: "R. Sharma",
    });

    // 4 runs (even) -> strike does not rotate
    expect(
      resolveActiveBattersFromCycleBalls("IND", [
        { batterRuns: 4, extraRuns: 0, extraType: "NONE", isWicket: false, dismissedPlayer: null, isLegalDelivery: true },
      ]),
    ).toEqual({
      strikerName: "R. Sharma",
      nonStrikerName: "Y. Jaiswal",
    });

    // 1 bye -> rotates strike; wide -> does not rotate strike or advance legal ball count
    expect(
      resolveActiveBattersFromCycleBalls("IND", [
        { batterRuns: 0, extraRuns: 1, extraType: "BYE", isWicket: false, dismissedPlayer: null, isLegalDelivery: true },
        { batterRuns: 0, extraRuns: 1, extraType: "WIDE", isWicket: false, dismissedPlayer: null, isLegalDelivery: false },
      ]),
    ).toEqual({
      strikerName: "Y. Jaiswal",
      nonStrikerName: "R. Sharma",
    });

    // End of over (6 dot balls) -> rotates strike to Y. Jaiswal
    const sixDots = Array.from({ length: 6 }, () => ({
      batterRuns: 0,
      extraRuns: 0,
      extraType: "NONE" as const,
      isWicket: false,
      dismissedPlayer: null,
      isLegalDelivery: true,
    }));
    expect(resolveActiveBattersFromCycleBalls("IND", sixDots)).toEqual({
      strikerName: "Y. Jaiswal",
      nonStrikerName: "R. Sharma",
    });

    // Striker dismissed -> V. Kohli comes in as striker; non-striker run out -> V. Kohli replaces non-striker
    expect(
      resolveActiveBattersFromCycleBalls("IND", [
        { batterRuns: 0, extraRuns: 0, extraType: "NONE", isWicket: true, dismissedPlayer: "R. Sharma", isLegalDelivery: true },
      ]),
    ).toEqual({
      strikerName: "V. Kohli",
      nonStrikerName: "Y. Jaiswal",
    });
    expect(
      resolveActiveBattersFromCycleBalls("IND", [
        { batterRuns: 0, extraRuns: 0, extraType: "NONE", isWicket: true, dismissedPlayer: "Y. Jaiswal", isLegalDelivery: true },
      ]),
    ).toEqual({
      strikerName: "R. Sharma",
      nonStrikerName: "V. Kohli",
    });

    // WIDE with extraRuns = 2 (1 wide penalty + 1 completed run) rotates strike
    expect(
      resolveActiveBattersFromCycleBalls("IND", [
        { batterRuns: 0, extraRuns: 2, extraType: "WIDE", isWicket: false, dismissedPlayer: null, isLegalDelivery: false },
      ]),
    ).toEqual({
      strikerName: "Y. Jaiswal",
      nonStrikerName: "R. Sharma",
    });

    // NO_BALL with batterRuns = 1 rotates strike
    expect(
      resolveActiveBattersFromCycleBalls("IND", [
        { batterRuns: 1, extraRuns: 1, extraType: "NO_BALL", isWicket: false, dismissedPlayer: null, isLegalDelivery: false },
      ]),
    ).toEqual({
      strikerName: "Y. Jaiswal",
      nonStrikerName: "R. Sharma",
    });

    // Wicket on the 6th legal delivery: V. Kohli replaces R. Sharma, then end-of-over rotates Y. Jaiswal onto strike
    const fiveDotsThenWicket = [
      ...Array.from({ length: 5 }, () => ({
        batterRuns: 0,
        extraRuns: 0,
        extraType: "NONE" as const,
        isWicket: false,
        dismissedPlayer: null,
        isLegalDelivery: true,
      })),
      {
        batterRuns: 0,
        extraRuns: 0,
        extraType: "NONE" as const,
        isWicket: true,
        dismissedPlayer: "R. Sharma",
        isLegalDelivery: true,
      },
    ];
    expect(resolveActiveBattersFromCycleBalls("IND", fiveDotsThenWicket)).toEqual({
      strikerName: "Y. Jaiswal",
      nonStrikerName: "V. Kohli",
    });
  });

  it("simulates BYE and LEG_BYE outcomes with zero batter runs", () => {
    const bye = generateRealisticDeliveryOutcome("IND", 0, 0, () => 0.91, "R. Sharma");
    expect(bye.extraType).toBe("BYE");
    expect(bye.batterRuns).toBe(0);
    expect(bye.extraRuns).toBe(1);

    const legBye = generateRealisticDeliveryOutcome("IND", 0, 0, () => 0.93, "R. Sharma");
    expect(legBye.extraType).toBe("LEG_BYE");
    expect(legBye.batterRuns).toBe(0);
    expect(legBye.extraRuns).toBe(1);
  });
});

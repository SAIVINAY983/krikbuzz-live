import type { ExtraType } from "@krikbuzz/shared";

export interface InningsState {
  runs: number;
  wickets: number;
  legalBalls: number;
  totalOvers: number;
  targetRuns: number | null;
}

export interface DeliveryOutcomeInput {
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  batterName: string;
  bowlerName: string;
  commentary: string;
}

export interface ComputedInningsUpdate {
  totalRuns: number;
  isLegalDelivery: boolean;
  overNumber: number;
  ballNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  isCompleted: boolean;
}

const TEAM_A_BATTERS = [
  "R. Sharma",
  "Y. Jaiswal",
  "V. Kohli",
  "S. Yadav",
  "R. Pant",
  "H. Pandya",
  "R. Jadeja",
  "A. Patel",
  "K. Yadav",
  "J. Bumrah",
  "A. Singh",
];

const TEAM_B_BATTERS = [
  "T. Head",
  "M. Marsh",
  "S. Smith",
  "G. Maxwell",
  "M. Stoinis",
  "T. David",
  "M. Wade",
  "P. Cummins",
  "M. Starc",
  "A. Zampa",
  "J. Hazlewood",
];

const TEAM_A_BOWLERS = ["J. Bumrah", "A. Singh", "H. Pandya", "K. Yadav", "A. Patel"];
const TEAM_B_BOWLERS = ["M. Starc", "P. Cummins", "J. Hazlewood", "A. Zampa", "G. Maxwell"];

export function calculateOversString(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  return `${completedOvers}.${ballsInOver}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function isLegalExtraType(extraType: ExtraType): boolean {
  return extraType !== "WIDE" && extraType !== "NO_BALL";
}

export function computeNextDeliveryCoords(
  currentLegalBalls: number,
  isLegalDelivery: boolean,
): { overNumber: number; ballNumber: number; nextLegalBalls: number } {
  const overNumber = Math.floor(currentLegalBalls / 6);
  const ballNumber = (currentLegalBalls % 6) + 1;
  const nextLegalBalls = isLegalDelivery ? currentLegalBalls + 1 : currentLegalBalls;
  return { overNumber, ballNumber, nextLegalBalls };
}

export function applyDeliveryToInningsState(
  state: InningsState,
  delivery: Pick<DeliveryOutcomeInput, "batterRuns" | "extraRuns" | "extraType" | "isWicket">,
): ComputedInningsUpdate {
  const totalRuns = delivery.batterRuns + delivery.extraRuns;
  const isLegalDelivery = isLegalExtraType(delivery.extraType);
  const { overNumber, ballNumber, nextLegalBalls } = computeNextDeliveryCoords(
    state.legalBalls,
    isLegalDelivery,
  );
  const runs = state.runs + totalRuns;
  const wickets = state.wickets + (delivery.isWicket ? 1 : 0);
  const overs = calculateOversString(nextLegalBalls);
  const runRate = calculateRunRate(runs, nextLegalBalls);

  const maxLegalBalls = state.totalOvers * 6;
  const chasedTarget = state.targetRuns !== null && runs >= state.targetRuns;
  const isCompleted = wickets >= 10 || nextLegalBalls >= maxLegalBalls || chasedTarget;

  return {
    totalRuns,
    isLegalDelivery,
    overNumber,
    ballNumber,
    runs,
    wickets,
    legalBalls: nextLegalBalls,
    overs,
    runRate,
    isCompleted,
  };
}

export function getRunsCompletedForStrikeRotation(
  delivery: Pick<DeliveryOutcomeInput, "batterRuns" | "extraRuns" | "extraType">,
): number {
  if (delivery.extraType === "BYE" || delivery.extraType === "LEG_BYE") {
    return delivery.batterRuns + delivery.extraRuns;
  }
  if (delivery.extraType === "WIDE") {
    return Math.max(0, delivery.extraRuns - 1) + delivery.batterRuns;
  }
  // NONE and NO_BALL: batterRuns determine end-to-end crossing
  return delivery.batterRuns;
}

export interface CycleBallStrikeInput {
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  isWicket: boolean;
  dismissedPlayer: string | null;
  isLegalDelivery: boolean;
}

export function resolveActiveBattersFromCycleBalls(
  battingShort: string,
  cycleBalls: readonly CycleBallStrikeInput[],
): { strikerName: string; nonStrikerName: string } {
  const batters = battingShort === "IND" ? TEAM_A_BATTERS : TEAM_B_BATTERS;
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextIdx = 2;
  let legalBalls = 0;

  for (const ball of cycleBalls) {
    if (ball.isWicket) {
      const incomingIdx = Math.min(nextIdx, batters.length - 1);
      nextIdx += 1;
      if (ball.dismissedPlayer && ball.dismissedPlayer === batters[nonStrikerIdx]) {
        nonStrikerIdx = incomingIdx;
      } else {
        strikerIdx = incomingIdx;
      }
    }

    const runsCompleted = getRunsCompletedForStrikeRotation(ball);
    if (runsCompleted % 2 === 1) {
      const tmp = strikerIdx;
      strikerIdx = nonStrikerIdx;
      nonStrikerIdx = tmp;
    }

    if (ball.isLegalDelivery) {
      legalBalls += 1;
      if (legalBalls % 6 === 0) {
        const tmp = strikerIdx;
        strikerIdx = nonStrikerIdx;
        nonStrikerIdx = tmp;
      }
    }
  }

  return {
    strikerName: batters[strikerIdx] ?? "Batter",
    nonStrikerName: batters[nonStrikerIdx] ?? "Non-Striker",
  };
}

export function generateRealisticDeliveryOutcome(
  battingShort: string,
  wicketsLost: number,
  currentLegalBalls: number,
  rng: () => number = Math.random,
  activeStrikerName?: string,
): DeliveryOutcomeInput {
  const batters = battingShort === "IND" ? TEAM_A_BATTERS : TEAM_B_BATTERS;
  const bowlers = battingShort === "IND" ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;

  const batterIndex = Math.min(wicketsLost, batters.length - 1);
  const batterName = activeStrikerName ?? batters[batterIndex] ?? "Batter";
  const overIndex = Math.floor(currentLegalBalls / 6);
  const bowlerName = bowlers[overIndex % bowlers.length] ?? "Bowler";

  const roll = rng();

  if (roll < 0.3) {
    return {
      batterRuns: 0,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, dot ball. Solid defence.`,
    };
  }

  if (roll < 0.62) {
    return {
      batterRuns: 1,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, 1 run. Tucked away into the gap.`,
    };
  }

  if (roll < 0.72) {
    return {
      batterRuns: 2,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, 2 runs. Quick running between the wickets.`,
    };
  }

  if (roll < 0.74) {
    return {
      batterRuns: 3,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, 3 runs. Deep outfield saves the boundary.`,
    };
  }

  if (roll < 0.86) {
    return {
      batterRuns: 4,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, FOUR! Cracked through the covers.`,
    };
  }

  if (roll < 0.9) {
    return {
      batterRuns: 6,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, SIX! Clean strike over long-on.`,
    };
  }

  if (roll < 0.92) {
    return {
      batterRuns: 0,
      extraRuns: 1,
      extraType: "BYE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, 1 bye. Past the keeper, quick single stolen.`,
    };
  }

  if (roll < 0.94) {
    return {
      batterRuns: 0,
      extraRuns: 1,
      extraType: "LEG_BYE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, 1 leg bye. Off the pads into the gap.`,
    };
  }

  if (roll < 0.96) {
    return {
      batterRuns: 0,
      extraRuns: 1,
      extraType: "WIDE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, 1 wide. Strays down the leg side.`,
    };
  }

  if (roll < 0.98) {
    return {
      batterRuns: 1,
      extraRuns: 1,
      extraType: "NO_BALL",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      batterName,
      bowlerName,
      commentary: `${bowlerName} to ${batterName}, NO BALL! Overstepped, 2 runs added.`,
    };
  }

  const wicketTypes = ["bowled", "caught", "lbw"];
  const wicketType = wicketTypes[Math.floor(rng() * wicketTypes.length)] ?? "caught";
  return {
    batterRuns: 0,
    extraRuns: 0,
    extraType: "NONE",
    isWicket: true,
    wicketType,
    dismissedPlayer: batterName,
    batterName,
    bowlerName,
    commentary: `${bowlerName} to ${batterName}, OUT (${wicketType})! Big breakthrough!`,
  };
}

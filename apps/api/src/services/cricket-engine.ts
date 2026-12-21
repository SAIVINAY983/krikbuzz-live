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

export function generateRealisticDeliveryOutcome(
  battingShort: string,
  wicketsLost: number,
  currentLegalBalls: number,
  rng: () => number = Math.random,
): DeliveryOutcomeInput {
  const batters = battingShort === "IND" ? TEAM_A_BATTERS : TEAM_B_BATTERS;
  const bowlers = battingShort === "IND" ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;

  const batterIndex = Math.min(wicketsLost, batters.length - 1);
  const batterName = batters[batterIndex] ?? "Batter";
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

  if (roll < 0.91) {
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

  if (roll < 0.95) {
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

  if (roll < 0.97) {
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

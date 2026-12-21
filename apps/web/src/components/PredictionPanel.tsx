import type {
  BallDeliveryDto,
  InningsDto,
  MatchSummaryDto,
  PredictionBucket,
  PredictionDto,
  PublicUser,
} from "@krikbuzz/shared";
import { CheckCircle2, Lock, Target } from "lucide-react";
import { useState } from "react";
import { ApiClientError, submitPrediction } from "../lib/api";

const BUCKETS: { value: PredictionBucket; label: string; hint: string }[] = [
  { value: "0-5", label: "0–5 Runs", hint: "Tight over" },
  { value: "6-10", label: "6–10 Runs", hint: "Balanced over" },
  { value: "11+", label: "11+ Runs", hint: "Big over" },
];

interface PredictionPanelProps {
  match: MatchSummaryDto;
  activeInnings: InningsDto | undefined;
  recentBalls: BallDeliveryDto[];
  token: string | null;
  user: PublicUser | null;
  myPredictions: PredictionDto[];
  onPredictionCreated: (prediction: PredictionDto) => void;
}

export function computeNextEligibleOver(
  match: MatchSummaryDto,
  activeInnings: InningsDto | undefined,
  recentBalls: BallDeliveryDto[],
): { inningsNumber: number; overNumber: number; isLocked: boolean } {
  const inningsNumber = activeInnings?.inningsNumber ?? match.currentInnings;
  if (!activeInnings || activeInnings.isCompleted) {
    return { inningsNumber, overNumber: 0, isLocked: true };
  }

  const currentOver = Math.floor(activeInnings.legalBalls / 6);
  const currentOverHasBall = recentBalls.some(
    (b) => b.inningsNumber === inningsNumber && b.overNumber === currentOver,
  );

  const nextOver =
    activeInnings.legalBalls % 6 === 0 && !currentOverHasBall
      ? currentOver
      : currentOver + 1;

  if (nextOver >= match.totalOvers) {
    return { inningsNumber, overNumber: match.totalOvers - 1, isLocked: true };
  }

  return { inningsNumber, overNumber: nextOver, isLocked: false };
}

export function PredictionPanel({
  match,
  activeInnings,
  recentBalls,
  token,
  user,
  myPredictions,
  onPredictionCreated,
}: PredictionPanelProps) {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "duplicate" | "locked" | "error";
    message: string;
  } | null>(null);

  const { inningsNumber, overNumber, isLocked } = computeNextEligibleOver(
    match,
    activeInnings,
    recentBalls,
  );

  const existingForTarget = myPredictions.find(
    (p) => p.inningsNumber === inningsNumber && p.overNumber === overNumber,
  );

  async function handleSubmit() {
    if (!token || !selectedBucket) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await submitPrediction(match.id, token, {
        innings: inningsNumber,
        over: overNumber,
        bucket: selectedBucket,
      });
      onPredictionCreated(created);
      setFeedback({
        kind: "success",
        message: `Locked in "${created.bucket}" for Innings ${inningsNumber}, Over ${overNumber + 1}.`,
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === "DUPLICATE_PREDICTION") {
          setFeedback({ kind: "duplicate", message: err.message });
        } else if (err.code === "OVER_LOCKED") {
          setFeedback({ kind: "locked", message: err.message });
        } else {
          setFeedback({ kind: "error", message: err.message });
        }
      } else {
        setFeedback({ kind: "error", message: "Unable to submit prediction." });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Target className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-semibold text-white">Predict Next Over</h2>
        </div>
        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
          Innings {inningsNumber} &bull; Over {overNumber + 1}
        </span>
      </div>

      <p className="mt-1.5 text-xs text-slate-400">
        Exact match: 10 pts &bull; Adjacent bucket: 3 pts &bull; Locks on first ball of over.
      </p>

      {isLocked ? (
        <div
          role="status"
          className="mt-4 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-xs text-amber-200"
        >
          <Lock className="h-4 w-4 shrink-0 text-amber-400" />
          <span>No eligible upcoming over is open right now.</span>
        </div>
      ) : existingForTarget ? (
        <div
          role="status"
          className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-3 text-xs text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            You predicted <strong>{existingForTarget.bucket}</strong> for Innings{" "}
            {inningsNumber}, Over {overNumber + 1}.
          </span>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <div
            role="radiogroup"
            aria-label={`Run bucket prediction for Innings ${inningsNumber} Over ${overNumber + 1}`}
            className="grid grid-cols-3 gap-2.5"
          >
            {BUCKETS.map((b) => {
              const active = selectedBucket === b.value;
              return (
                <button
                  key={b.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setSelectedBucket(b.value)}
                  className={`flex flex-col items-center rounded-xl border px-3 py-3 text-center transition focus:outline-none focus:ring-2 focus:ring-emerald-400/60 ${
                    active
                      ? "border-emerald-400 bg-emerald-500/20 text-white"
                      : "border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600 hover:text-white"
                  }`}
                >
                  <span className="text-sm font-bold">{b.label}</span>
                  <span className="mt-0.5 text-[11px] text-slate-400">{b.hint}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={!token || user?.role !== "FAN" || !selectedBucket || submitting}
            onClick={() => void handleSubmit()}
            className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {!token
              ? "Sign in as a FAN to predict"
              : user?.role !== "FAN"
                ? "FAN role required to predict"
                : submitting
                  ? "Submitting..."
                  : `Lock Prediction for Over ${overNumber + 1}`}
          </button>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.kind === "success" ? "status" : "alert"}
          className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.kind === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : feedback.kind === "duplicate" || feedback.kind === "locked"
                ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {myPredictions.length > 0 && (
        <div className="mt-4 border-t border-slate-800 pt-3">
          <h3 className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
            Your Predictions
          </h3>
          <ul className="mt-2 space-y-1.5">
            {myPredictions
              .slice(-4)
              .reverse()
              .map((pred) => (
                <li
                  key={pred.id}
                  className="flex items-center justify-between rounded-lg bg-slate-950/60 px-3 py-1.5 text-xs"
                >
                  <span className="text-slate-300">
                    Inn {pred.inningsNumber} &bull; Over {pred.overNumber + 1}:{" "}
                    <strong className="text-white">{pred.bucket}</strong>
                  </span>
                  <span
                    className={
                      pred.points === null
                        ? "text-slate-400"
                        : pred.points > 0
                          ? "font-semibold text-emerald-300"
                          : "text-slate-400"
                    }
                  >
                    {pred.points === null ? "Pending" : `${pred.points} pts`}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}

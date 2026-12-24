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
    <section
      aria-label="Predict Next Over"
      className="border border-[#070e1b]/15 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#070e1b]/10 pb-3">
        <div className="flex items-center gap-2">
          <Target className="h-5 w-5 text-[#070e1b]" />
          <h2 className="font-display text-lg font-extrabold tracking-wide text-[#070e1b] uppercase">
            Predict Next Over
          </h2>
        </div>
        <span className="bg-[#070e1b] px-2.5 py-0.5 font-mono text-xs font-bold text-[#facc15]">
          Inn {inningsNumber} &bull; Over {overNumber + 1}
        </span>
      </div>

      <p className="mt-2 text-xs text-[#070e1b]/70">
        Exact match: <strong className="text-[#070e1b]">10 pts</strong> &bull; Adjacent: 3 pts &bull; Locks on first ball of over.
      </p>

      {isLocked ? (
        <div
          role="status"
          className="mt-4 flex items-center gap-2 border border-amber-700/30 bg-amber-50 px-3.5 py-3 text-xs font-medium text-amber-900"
        >
          <Lock className="h-4 w-4 shrink-0 text-amber-700" />
          <span>No eligible upcoming over is open right now.</span>
        </div>
      ) : existingForTarget ? (
        <div
          role="status"
          className="mt-4 flex items-center gap-2 border border-[#070e1b]/20 bg-[#facc15]/25 px-3.5 py-3 text-xs font-semibold text-[#070e1b]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#070e1b]" />
          <span>
            Locked in <strong>{existingForTarget.bucket}</strong> for Innings{" "}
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
                  className={`flex flex-col items-center border px-2.5 py-3 text-center transition focus:outline-none focus:ring-2 focus:ring-[#070e1b] ${
                    active
                      ? "border-[#070e1b] bg-[#facc15] text-[#070e1b]"
                      : "border-[#070e1b]/20 bg-[#f7f5ef] text-[#070e1b] hover:border-[#070e1b]"
                  }`}
                >
                  <span className="text-sm font-extrabold">{b.label}</span>
                  <span
                    className={`mt-0.5 text-[11px] ${
                      active ? "text-[#070e1b]/80" : "text-[#070e1b]/60"
                    }`}
                  >
                    {b.hint}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={!token || user?.role !== "FAN" || !selectedBucket || submitting}
            onClick={() => void handleSubmit()}
            className="w-full bg-[#070e1b] px-4 py-2.5 text-xs font-extrabold tracking-wider text-[#facc15] uppercase transition hover:bg-[#101d35] disabled:cursor-not-allowed disabled:opacity-45"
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
          className={`mt-3 border px-3.5 py-2.5 text-xs font-semibold ${
            feedback.kind === "success"
              ? "border-[#070e1b]/20 bg-[#facc15]/25 text-[#070e1b]"
              : feedback.kind === "duplicate" || feedback.kind === "locked"
                ? "border-amber-700/30 bg-amber-50 text-amber-900"
                : "border-rose-700/30 bg-rose-50 text-rose-900"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {myPredictions.length > 0 && (
        <div className="mt-4 border-t border-[#070e1b]/10 pt-3">
          <h3 className="font-mono text-[11px] font-bold tracking-wider text-[#070e1b]/60 uppercase">
            Your Predictions
          </h3>
          <ul className="mt-2 space-y-1.5">
            {myPredictions
              .slice(-4)
              .reverse()
              .map((pred) => (
                <li
                  key={pred.id}
                  className="flex items-center justify-between border border-[#070e1b]/10 bg-[#f7f5ef] px-3 py-1.5 text-xs"
                >
                  <span className="text-[#070e1b]/80">
                    Inn {pred.inningsNumber} &bull; Over {pred.overNumber + 1}:{" "}
                    <strong className="text-[#070e1b]">{pred.bucket}</strong>
                  </span>
                  <span
                    className={`font-mono ${
                      pred.points === null
                        ? "text-[#070e1b]/60"
                        : pred.points > 0
                          ? "font-extrabold text-emerald-700"
                          : "text-[#070e1b]/60"
                    }`}
                  >
                    {pred.points === null ? "Pending" : `${pred.points} pts`}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}
    </section>
  );
}

import { ASK_QUESTION_MAX_LENGTH, type PublicUser } from "@krikbuzz/shared";
import { Loader2, Send, Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiClientError, askMatchQuestion } from "../lib/api";

const EXAMPLE_QUESTIONS = [
  "What's the current score?",
  "Who is the top scorer?",
  "How many sixes have been hit?",
  "What happened in the last over?",
];

interface AskMatchPanelProps {
  matchId: string;
  token: string | null;
  user: PublicUser | null;
}

export function AskMatchPanel({ matchId, token, user }: AskMatchPanelProps) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askedQuestion, setAskedQuestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submitQuestion(qText: string) {
    const trimmed = qText.trim();
    if (!token || user?.role !== "FAN" || trimmed.length < 3 || loading) return;

    setLoading(true);
    setError(null);
    setAskedQuestion(trimmed);
    try {
      const res = await askMatchQuestion(matchId, token, trimmed);
      setAnswer(res.answer);
    } catch (err) {
      setAnswer(null);
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to reach Ask the Match right now.",
      );
    } finally {
      setLoading(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <section
      aria-label="Ask the Match"
      className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="flex items-center gap-2">
        <Sparkles className="h-5 w-5 text-emerald-400" />
        <h2 className="text-base font-semibold text-white">Ask the Match</h2>
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Ask Gemini AI about live match stats, batters, boundaries, or the last over.
      </p>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {EXAMPLE_QUESTIONS.map((example) => (
          <button
            key={example}
            type="button"
            disabled={!token || user?.role !== "FAN" || loading}
            onClick={() => {
              setQuestion(example);
              void submitQuestion(example);
            }}
            className="rounded-full border border-slate-700/80 bg-slate-950/70 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {example}
          </button>
        ))}
      </div>

      <form onSubmit={handleFormSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-match-input"
          type="text"
          maxLength={ASK_QUESTION_MAX_LENGTH}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={!token || user?.role !== "FAN" || loading}
          placeholder={
            !token
              ? "Sign in as a FAN to ask about the match..."
              : user?.role !== "FAN"
                ? "FAN role required"
                : "Ask about score, batters, sixes, or last over..."
          }
          className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!token || user?.role !== "FAN" || question.trim().length < 3 || loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Asking...
            </>
          ) : (
            <>
              <Send className="h-4 w-4" />
              Ask
            </>
          )}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {answer && (
        <div
          aria-live="polite"
          className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-3.5 text-xs"
        >
          {askedQuestion && (
            <div className="font-medium text-emerald-300">Q: {askedQuestion}</div>
          )}
          <p className="mt-1.5 text-sm leading-relaxed text-slate-100">{answer}</p>
        </div>
      )}
    </section>
  );
}

import type { PublicUser } from "@krikbuzz/shared";
import { LogIn, LogOut, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiClientError, loginUser, signupUser } from "../lib/api";

interface AuthBarProps {
  user: PublicUser | null;
  onAuthenticated: (token: string, user: PublicUser) => void;
  onLogout: () => void;
}

export function AuthBar({ user, onAuthenticated, onLogout }: AuthBarProps) {
  const [mode, setMode] = useState<"closed" | "login" | "signup">("closed");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (user) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 text-sm">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          <span className="font-medium text-slate-100">{user.name}</span>
          <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-300">
            {user.role}
          </span>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-400/50"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign out
        </button>
      </div>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result =
        mode === "signup"
          ? await signupUser({ name, email, password })
          : await loginUser({ email, password });
      onAuthenticated(result.token, result.user);
      setMode("closed");
      setPassword("");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-300 sm:text-sm">
          Sign in as a <span className="font-semibold text-emerald-300">FAN</span> to submit
          over-by-over predictions.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode(mode === "login" ? "closed" : "login");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-700"
          >
            <LogIn className="h-3.5 w-3.5" />
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode(mode === "signup" ? "closed" : "signup");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Join as Fan
          </button>
        </div>
      </div>

      {mode !== "closed" && (
        <form onSubmit={handleSubmit} className="mt-4 grid gap-3 border-t border-slate-800 pt-4 sm:grid-cols-3">
          {mode === "signup" && (
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Display Name
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Virat Fan"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
              />
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Password
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 8 characters"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
            />
          </label>
          <div className="flex items-end gap-2 sm:col-span-3">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting
                ? "Please wait..."
                : mode === "signup"
                  ? "Create Fan Account"
                  : "Sign In"}
            </button>
            {error && (
              <span role="alert" className="text-xs text-rose-400">
                {error}
              </span>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

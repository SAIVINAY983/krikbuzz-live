import type { PublicUser } from "@krikbuzz/shared";
import { LogIn, LogOut, ShieldCheck, UserPlus } from "lucide-react";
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
      <div className="flex flex-wrap items-center justify-between gap-3 border border-[#070e1b]/15 bg-white px-4 py-2.5 text-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center bg-[#070e1b] text-[#facc15]">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <span className="font-bold text-[#070e1b]">{user.name}</span>
          <span className="bg-[#facc15] px-2 py-0.5 font-mono text-[11px] font-extrabold tracking-wide text-[#070e1b] uppercase">
            {user.role}
          </span>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1.5 border border-[#070e1b]/20 bg-[#f7f5ef] px-3 py-1.5 text-xs font-bold text-[#070e1b] transition hover:border-[#070e1b]"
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
    <div className="border border-[#070e1b]/15 bg-white px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#070e1b]/80 sm:text-sm">
          Sign in as a <span className="font-extrabold text-[#070e1b]">FAN</span> to predict overs,
          join Fan Zone chat, and ask the AI match assistant.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode(mode === "login" ? "closed" : "login");
            }}
            className="inline-flex items-center gap-1.5 border border-[#070e1b]/25 bg-[#f7f5ef] px-3 py-1.5 text-xs font-bold text-[#070e1b] transition hover:border-[#070e1b]"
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
            className="inline-flex items-center gap-1.5 bg-[#facc15] px-3.5 py-1.5 text-xs font-extrabold text-[#070e1b] transition hover:bg-[#fde047]"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Join as Fan
          </button>
        </div>
      </div>

      {mode !== "closed" && (
        <form
          onSubmit={handleSubmit}
          className="mt-4 grid gap-3 border-t border-[#070e1b]/15 pt-4 sm:grid-cols-3"
        >
          {mode === "signup" && (
            <label className="flex flex-col gap-1 text-xs font-bold text-[#070e1b]">
              Display Name
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Dhoni Fan"
                className="border border-[#070e1b]/25 bg-[#f7f5ef] px-3 py-2 text-sm text-[#070e1b] focus:border-[#070e1b] focus:outline-none"
              />
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs font-bold text-[#070e1b]">
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="border border-[#070e1b]/25 bg-[#f7f5ef] px-3 py-2 text-sm text-[#070e1b] focus:border-[#070e1b] focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-bold text-[#070e1b]">
            Password
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 8 characters"
              className="border border-[#070e1b]/25 bg-[#f7f5ef] px-3 py-2 text-sm text-[#070e1b] focus:border-[#070e1b] focus:outline-none"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
            <button
              type="submit"
              disabled={submitting}
              className="bg-[#070e1b] px-4 py-2 text-xs font-extrabold text-[#facc15] uppercase transition hover:bg-[#101d35] disabled:opacity-50"
            >
              {submitting
                ? "Please wait..."
                : mode === "signup"
                  ? "Create Fan Account"
                  : "Sign In"}
            </button>
            {error && (
              <span role="alert" className="text-xs font-semibold text-rose-700">
                {error}
              </span>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

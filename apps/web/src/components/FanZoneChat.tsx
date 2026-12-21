import {
  CHAT_MESSAGE_MAX_LENGTH,
  type ChatMessageDto,
  type PublicUser,
} from "@krikbuzz/shared";
import { MessageSquare, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiClientError, sendChatMessage } from "../lib/api";

interface FanZoneChatProps {
  matchId: string;
  messages: ChatMessageDto[];
  token: string | null;
  user: PublicUser | null;
  wsConnected: boolean;
  onMessageSent: (message: ChatMessageDto) => void;
}

export function FanZoneChat({
  matchId,
  messages,
  token,
  user,
  wsConnected,
  onMessageSent,
}: FanZoneChatProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "rejected" | "rate-limit" | "error";
    message: string;
  } | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!token || !trimmed) return;

    setSending(true);
    setFeedback(null);
    try {
      const saved = await sendChatMessage(matchId, token, trimmed);
      onMessageSent(saved);
      setText("");
      setFeedback({ kind: "success", message: "Message posted to Fan Zone." });
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === "MODERATION_REJECTED" || err.status === 422) {
          setFeedback({
            kind: "rejected",
            message: err.message,
          });
        } else if (err.code === "RATE_LIMIT_EXCEEDED" || err.status === 429) {
          setFeedback({
            kind: "rate-limit",
            message: err.message,
          });
        } else {
          setFeedback({ kind: "error", message: err.message });
        }
      } else {
        setFeedback({
          kind: "error",
          message: "Unable to send message. Check your connection.",
        });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-label="Fan Zone Chat"
      className="flex flex-col rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-semibold text-white">Fan Zone Live Chat</h2>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            wsConnected
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-amber-500/30 bg-amber-500/10 text-amber-300"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              wsConnected ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {wsConnected ? "Live Stream Connected" : "Reconnecting..."}
        </span>
      </div>

      <p className="mt-1 text-xs text-slate-400">
        AI-moderated supporter chat &bull; Max 5 messages per 10 seconds.
      </p>

      <div
        aria-live="polite"
        className="mt-4 flex max-h-80 min-h-48 flex-col gap-2 overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-950/60 p-3"
      >
        {messages.length === 0 ? (
          <p className="my-auto text-center text-xs text-slate-500">
            No fan messages yet. Be the first to cheer for your team!
          </p>
        ) : (
          messages.map((msg) => (
            <article
              key={msg.id}
              className="rounded-lg border border-slate-800/70 bg-slate-900/70 px-3 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-300">{msg.senderName}</span>
                <time
                  dateTime={msg.createdAt}
                  className="font-mono text-[11px] text-slate-500"
                >
                  {new Date(msg.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </time>
              </div>
              <p className="mt-1 break-words text-slate-100">{msg.text}</p>
            </article>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="fan-chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="fan-chat-input"
            type="text"
            maxLength={CHAT_MESSAGE_MAX_LENGTH}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={!token || user?.role !== "FAN" || sending}
            placeholder={
              !token
                ? "Sign in as a FAN to join the chat..."
                : user?.role !== "FAN"
                  ? "FAN role required to post messages"
                  : "Cheer on the match..."
            }
            className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!token || user?.role !== "FAN" || !text.trim() || sending}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Send className="h-4 w-4" />
            {sending ? "Sending..." : "Send"}
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span>
            {text.length}/{CHAT_MESSAGE_MAX_LENGTH}
          </span>
        </div>
      </form>

      {feedback && (
        <div
          role={feedback.kind === "success" ? "status" : "alert"}
          className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.kind === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : feedback.kind === "rejected" || feedback.kind === "rate-limit"
                ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          {feedback.message}
        </div>
      )}
    </section>
  );
}

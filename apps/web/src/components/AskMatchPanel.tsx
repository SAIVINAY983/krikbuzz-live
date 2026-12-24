import { ASK_QUESTION_MAX_LENGTH, type PublicUser } from "@krikbuzz/shared";
import {
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Volume2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ApiClientError, askMatchQuestion } from "../lib/api";
import {
  getSpeechRecognitionConstructor,
  isSpeechSynthesisSupported,
  mapSpeechErrorToMessage,
  pickEnglishVoice,
  type SpeechRecognitionLike,
} from "../lib/voice";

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
  isOffline?: boolean;
}

export function AskMatchPanel({
  matchId,
  token,
  user,
  isOffline = false,
}: AskMatchPanelProps) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askedQuestion, setAskedQuestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [speechSupported] = useState(() => getSpeechRecognitionConstructor() !== null);
  const [ttsSupported] = useState(() => isSpeechSynthesisSupported());
  const [isRecording, setIsRecording] = useState(false);
  const [voiceTranscriptPreview, setVoiceTranscriptPreview] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [hasSpokenAnswer, setHasSpokenAnswer] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const isFanAuthenticated = Boolean(token && user?.role === "FAN") && !isOffline;

  const stopRecording = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore if already stopped
      }
      recognitionRef.current = null;
    }
    setIsRecording(false);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (isSpeechSynthesisSupported()) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.onstart = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore cleanup errors
        }
        recognitionRef.current = null;
      }
      if (isSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, [matchId]);

  function handleToggleRecording() {
    if (!isFanAuthenticated || loading) return;

    if (isRecording) {
      stopRecording();
      return;
    }

    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor) {
      setVoiceError("Voice input is not supported in this browser. Type your question below.");
      return;
    }

    stopSpeaking();
    setVoiceError(null);

    try {
      const recognition = new RecognitionCtor();
      recognition.lang = "en-IN";
      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onstart = () => {
        setIsRecording(true);
      };

      recognition.onresult = (event) => {
        let combined = "";
        for (let i = 0; i < event.results.length; i++) {
          const item = event.results[i];
          if (item?.[0]?.transcript) {
            combined += `${item[0].transcript} `;
          }
        }
        const cleaned = combined.trim().slice(0, ASK_QUESTION_MAX_LENGTH);
        if (cleaned) {
          setQuestion(cleaned);
          setVoiceTranscriptPreview(cleaned);
        }
      };

      recognition.onerror = (event) => {
        const msg = mapSpeechErrorToMessage(event.error);
        if (msg) {
          setVoiceError(msg);
        }
        setIsRecording(false);
        recognitionRef.current = null;
      };

      recognition.onend = () => {
        setIsRecording(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setVoiceError("Unable to start microphone recording. Please type your question instead.");
      setIsRecording(false);
      recognitionRef.current = null;
    }
  }

  function handleSpeakAnswer(textToSpeak: string) {
    if (!ttsSupported || !textToSpeak.trim()) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    const voice = pickEnglishVoice(window.speechSynthesis.getVoices());
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = "en-IN";
    }
    utterance.rate = 1;
    utterance.onstart = () => {
      setIsSpeaking(true);
      setHasSpokenAnswer(true);
    };
    utterance.onend = () => {
      setIsSpeaking(false);
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
    };

    window.speechSynthesis.speak(utterance);
  }

  async function submitQuestion(qText: string) {
    const trimmed = qText.trim();
    if (!isFanAuthenticated || trimmed.length < 3 || loading) return;

    if (isRecording) {
      stopRecording();
    }
    stopSpeaking();

    setLoading(true);
    setError(null);
    setVoiceError(null);
    setHasSpokenAnswer(false);
    setAskedQuestion(trimmed);
    try {
      const res = await askMatchQuestion(matchId, token!, trimmed);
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
      className="border border-[#070e1b]/15 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center bg-[#070e1b] text-[#facc15]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <h2 className="text-base font-bold text-[#070e1b]">Ask the Match</h2>
        </div>

        {isRecording && (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 border border-rose-600/30 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
            Listening (en-IN)...
          </span>
        )}
      </div>

      <p className="mt-1 text-xs text-[#070e1b]/65">
        Ask by voice or text about live match stats, batters, boundaries, or the last over.
      </p>

      {isOffline && (
        <p
          role="status"
          className="mt-2 border border-amber-600/30 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
        >
          Ask the Match requires a live backend connection and is unavailable offline. No offline AI answers are generated.
        </p>
      )}

      {!speechSupported && (
        <p className="mt-2 border border-[#070e1b]/15 bg-[#f7f5ef] px-2.5 py-1.5 text-[11px] text-[#070e1b]/75">
          Voice input is unavailable in this browser. Text Ask the Match remains fully active below.
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {EXAMPLE_QUESTIONS.map((example) => (
          <button
            key={example}
            type="button"
            disabled={!isFanAuthenticated || loading}
            onClick={() => {
              setQuestion(example);
              setVoiceTranscriptPreview(null);
              void submitQuestion(example);
            }}
            className="border border-[#070e1b]/15 bg-[#f7f5ef] px-2.5 py-1 text-[11px] font-medium text-[#070e1b]/80 transition hover:border-[#070e1b] hover:bg-[#070e1b] hover:text-[#facc15] disabled:cursor-not-allowed disabled:opacity-50"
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
          onChange={(e) => {
            setQuestion(e.target.value);
            if (!e.target.value.trim()) {
              setVoiceTranscriptPreview(null);
            }
          }}
          disabled={!isFanAuthenticated || loading}
          placeholder={
            !token
              ? "Sign in as a FAN to ask about the match..."
              : user?.role !== "FAN"
                ? "FAN role required"
                : "Ask about score, batters, sixes, or last over..."
          }
          className="min-w-0 flex-1 border border-[#070e1b]/20 bg-[#f7f5ef] px-3.5 py-2.5 text-sm text-[#070e1b] placeholder:text-[#070e1b]/45 focus:border-[#070e1b] focus:bg-white focus:outline-none disabled:opacity-50"
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleRecording}
            disabled={!isFanAuthenticated || loading || !speechSupported}
            aria-label={isRecording ? "Stop voice recording" : "Start voice question"}
            aria-pressed={isRecording}
            title={
              !speechSupported
                ? "Voice input not supported in this browser"
                : isRecording
                  ? "Stop recording"
                  : "Ask using microphone (en-IN)"
            }
            className={`inline-flex min-h-[42px] min-w-[42px] items-center justify-center gap-1.5 border px-3 py-2.5 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-[#070e1b]/40 disabled:cursor-not-allowed disabled:opacity-45 ${
              isRecording
                ? "border-rose-600/40 bg-rose-50 text-rose-800 hover:bg-rose-100"
                : "border-[#070e1b]/20 bg-[#f7f5ef] text-[#070e1b] hover:border-[#070e1b] hover:bg-white"
            }`}
          >
            {!speechSupported ? (
              <MicOff className="h-4 w-4" />
            ) : isRecording ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                <span className="sm:hidden">Stop</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4" />
                <span className="sm:hidden">Voice</span>
              </>
            )}
          </button>

          <button
            type="submit"
            disabled={!isFanAuthenticated || question.trim().length < 3 || loading}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 bg-[#facc15] px-4 py-2.5 text-sm font-bold text-[#070e1b] transition hover:bg-[#fde047] disabled:cursor-not-allowed disabled:opacity-45 sm:flex-initial"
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
        </div>
      </form>

      {voiceTranscriptPreview && (
        <p className="mt-2 text-[11px] font-medium text-emerald-800">
          Recognized speech loaded into the input — edit if needed, then press Ask.
        </p>
      )}

      {voiceError && (
        <div
          role="alert"
          className="mt-3 border border-amber-600/30 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900"
        >
          {voiceError}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 border border-rose-600/30 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {error}
        </div>
      )}

      {answer && (
        <div
          aria-live="polite"
          className="mt-3 border border-[#070e1b]/20 bg-[#f7f5ef] p-3.5 text-xs"
        >
          {askedQuestion && (
            <div className="font-bold text-[#070e1b]">Q: {askedQuestion}</div>
          )}
          <p className="mt-1.5 text-sm leading-relaxed text-[#070e1b]/90">{answer}</p>

          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#070e1b]/15 pt-2.5">
            {ttsSupported ? (
              <>
                <button
                  type="button"
                  onClick={() => handleSpeakAnswer(answer)}
                  aria-label={hasSpokenAnswer ? "Replay answer aloud" : "Read answer aloud"}
                  className="inline-flex items-center gap-1.5 border border-[#070e1b] bg-[#070e1b] px-2.5 py-1.5 text-xs font-bold text-[#facc15] transition hover:bg-[#101d35] focus:outline-none focus:ring-2 focus:ring-[#070e1b]/40"
                >
                  {hasSpokenAnswer && !isSpeaking ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Replay
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5" />
                      Read Aloud
                    </>
                  )}
                </button>

                {isSpeaking && (
                  <>
                    <button
                      type="button"
                      onClick={stopSpeaking}
                      aria-label="Stop speaking"
                      className="inline-flex items-center gap-1.5 border border-rose-600/40 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-100 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                    >
                      <Square className="h-3 w-3 fill-current" />
                      Stop Speaking
                    </button>
                    <span
                      role="status"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800"
                    >
                      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-600" />
                      Speaking...
                    </span>
                  </>
                )}
              </>
            ) : (
              <span className="text-[11px] text-[#070e1b]/65">
                Voice playback (speech synthesis) is not supported in this browser.
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

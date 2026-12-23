export interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

interface BrowserWindowLike {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
  speechSynthesis?: SpeechSynthesis;
}

export function getSpeechRecognitionConstructor(
  win: BrowserWindowLike | undefined = typeof window !== "undefined"
    ? (window as unknown as BrowserWindowLike)
    : undefined,
): SpeechRecognitionConstructor | null {
  if (!win) return null;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechSynthesisSupported(
  win: BrowserWindowLike | undefined = typeof window !== "undefined"
    ? (window as unknown as BrowserWindowLike)
    : undefined,
): boolean {
  return Boolean(
    win &&
      "speechSynthesis" in win &&
      win.speechSynthesis &&
      typeof SpeechSynthesisUtterance !== "undefined",
  );
}

export function pickEnglishVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  const enIn = voices.find((v) => v.lang.toLowerCase() === "en-in");
  if (enIn) return enIn;
  const enAny = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
  if (enAny) return enAny;
  return voices[0] ?? null;
}

export function mapSpeechErrorToMessage(errorCode: string): string {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission was denied. Allow mic access in your browser or type your question below.";
    case "no-speech":
      return "No speech was detected. Try speaking again or type your question.";
    case "audio-capture":
      return "No microphone was found. Connect a microphone or type your question.";
    case "network":
      return "Browser speech recognition hit a network error. You can type your question instead.";
    case "aborted":
      return "";
    default:
      return "Voice recognition could not complete. Please type your question instead.";
  }
}

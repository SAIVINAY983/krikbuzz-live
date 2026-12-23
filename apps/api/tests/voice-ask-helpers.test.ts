import { describe, expect, it } from "vitest";
import {
  getSpeechRecognitionConstructor,
  isSpeechSynthesisSupported,
  mapSpeechErrorToMessage,
  pickEnglishVoice,
} from "../../web/src/lib/voice.js";

describe("Voice Ask the Match helpers", () => {
  it("detects SpeechRecognition and webkitSpeechRecognition constructors safely", () => {
    class MockRecognition {}
    expect(getSpeechRecognitionConstructor(undefined)).toBeNull();
    expect(getSpeechRecognitionConstructor({})).toBeNull();
    expect(
      getSpeechRecognitionConstructor({
        SpeechRecognition: MockRecognition as never,
      }),
    ).toBe(MockRecognition);
    expect(
      getSpeechRecognitionConstructor({
        webkitSpeechRecognition: MockRecognition as never,
      }),
    ).toBe(MockRecognition);
  });

  it("detects speechSynthesis support safely", () => {
    expect(isSpeechSynthesisSupported(undefined)).toBe(false);
    expect(isSpeechSynthesisSupported({})).toBe(false);
  });

  it("prefers en-IN, then en-*, then fallback voice", () => {
    const voices = [
      { lang: "fr-FR", name: "French" },
      { lang: "en-US", name: "US English" },
      { lang: "en-IN", name: "Indian English" },
    ] as SpeechSynthesisVoice[];

    expect(pickEnglishVoice(voices)?.name).toBe("Indian English");
    expect(
      pickEnglishVoice([
        { lang: "fr-FR", name: "French" },
        { lang: "en-GB", name: "UK English" },
      ] as SpeechSynthesisVoice[])?.name,
    ).toBe("UK English");
    expect(pickEnglishVoice([])).toBeNull();
  });

  it("maps speech recognition errors to user-friendly fallback messages", () => {
    expect(mapSpeechErrorToMessage("not-allowed")).toContain("denied");
    expect(mapSpeechErrorToMessage("service-not-allowed")).toContain("denied");
    expect(mapSpeechErrorToMessage("no-speech")).toContain("No speech");
    expect(mapSpeechErrorToMessage("aborted")).toBe("");
  });
});

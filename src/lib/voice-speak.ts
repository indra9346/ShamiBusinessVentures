// Speaking an order alert in the browser with the office's voice settings (19 Nov 2026). Kept apart from the panel so
// the settings tab's "Play" and the live alerts sound the same.
//
// 15 Dec 2026 (client: one laptop said it in a man's voice about 2 seconds late, another in a woman's voice a second too
// early): every computer now
//   * waits for the browser's voice list (Chrome fills it a moment after the page opens; speaking before that used the
//     browser's own default voice),
//   * picks the voice the same way (the office's woman/man choice, installed on the computer, Indian English first),
//     unless this computer was given its own voice in Admin › Settings › Order alerts,
//   * plays the chime on one sound device that is woken first, and starts the words when the chime has ended
//     (CHIME_MS + AFTER_CHIME_MS), not on a fixed timer that ran even while the device was still asleep,
//   * says one alert at a time: the next chime waits until the words before it have been said.
import {
  AFTER_CHIME_MS, CHIME_MS, SUGGESTED_WORDING, rankVoices, voiceGender, type VoiceGender, type VoiceLanguage, type VoiceSettings,
} from "@/lib/order-alerts";

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

/** The browser's voices as they are now (may still be empty just after the page opened). */
export function browserVoices(): SpeechSynthesisVoice[] {
  return canSpeak() ? window.speechSynthesis.getVoices() : [];
}

let waitingForVoices: Promise<SpeechSynthesisVoice[]> | null = null;
/** The browser's voices, waiting up to 2 seconds for the list to arrive. */
export function loadVoices(waitMs = 2000): Promise<SpeechSynthesisVoice[]> {
  if (!canSpeak()) return Promise.resolve([]);
  const now = window.speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  waitingForVoices ??= new Promise((resolve) => {
    const synth = window.speechSynthesis;
    const done = () => {
      synth.removeEventListener("voiceschanged", done);
      window.clearTimeout(timer);
      waitingForVoices = null;
      resolve(synth.getVoices());
    };
    const timer = window.setTimeout(done, waitMs);
    synth.addEventListener("voiceschanged", done);
  });
  return waitingForVoices;
}

const OWN_VOICE_KEY = (language: VoiceLanguage) => `gb-order-voice-${language}`;
/** The voice this computer was given by name (empty = the office's choice). */
export function ownVoiceName(language: VoiceLanguage): string {
  try { return window.localStorage.getItem(OWN_VOICE_KEY(language)) ?? ""; } catch { return ""; }
}
export function setOwnVoiceName(language: VoiceLanguage, name: string) {
  try {
    if (name) window.localStorage.setItem(OWN_VOICE_KEY(language), name);
    else window.localStorage.removeItem(OWN_VOICE_KEY(language));
  } catch { /* this visit only */ }
}

/** The voice this computer says a language with: its own choice if still installed, else the best of the office's kind. */
export function voiceFor(voices: SpeechSynthesisVoice[], language: VoiceLanguage, gender: VoiceGender): SpeechSynthesisVoice | null {
  const own = ownVoiceName(language);
  const ranked = rankVoices(voices, language, gender);
  return (own ? ranked.find((v) => v.name === own) : undefined) ?? ranked[0] ?? null;
}

/** "Microsoft Heera - English (India) · woman · on this computer": how a voice is described in the settings. */
export function describeVoice(voice: Pick<SpeechSynthesisVoice, "name" | "localService">) {
  const kind = voiceGender(voice.name);
  return [voice.name, kind === "female" ? "woman" : kind === "male" ? "man" : null, voice.localService === false ? "online, may start late" : "on this computer"]
    .filter(Boolean).join(" · ");
}

/** Whether this computer can say Kannada. */
export const hasKannadaVoice = () => rankVoices(browserVoices(), "kn").length > 0;

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

let sound: AudioContext | null = null;
/** A short two-note chime; resolves true once it is playing (false: no sound device, or the browser keeps it asleep). */
async function chime(): Promise<boolean> {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return false;
    sound ??= new Ctx();
    const ctx = sound;
    if (ctx.state !== "running") await Promise.race([ctx.resume().catch(() => {}), wait(300)]);
    if (ctx.state !== "running") return false;
    const start = ctx.currentTime + 0.02;
    [880, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      const at = start + i * 0.18;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.4);
    });
    return true;
  } catch {
    return false;
  }
}

/** Told to the page when the browser refused to speak because nobody has clicked the page yet (OrderAlerts shows it). */
export const VOICE_BLOCKED = "gb-voice-blocked";
/** Words refused that way are said at the first click or key press, if that comes within 5 minutes (22 Dec 2026). */
const SAY_AFTER_CLICK_MS = 5 * 60_000;
let refused: { at: number; say: () => void }[] = [];
function sayAtFirstClick(say: () => void) {
  if (!refused.length) {
    const go = () => {
      window.removeEventListener("pointerdown", go, true);
      window.removeEventListener("keydown", go, true);
      const waiting = refused.filter((r) => Date.now() - r.at < SAY_AFTER_CLICK_MS);
      refused = [];
      for (const r of waiting) r.say();
    };
    window.addEventListener("pointerdown", go, true);
    window.addEventListener("keydown", go, true);
    window.dispatchEvent(new Event(VOICE_BLOCKED));
  }
  refused.push({ at: Date.now(), say });
}

/** Says the words and resolves when they have been said (or after a safe limit, if the browser never says so). */
function sayAll(words: string, times: number, voice: SpeechSynthesisVoice | null, language: VoiceLanguage, rate: number, onRefused?: () => void) {
  return new Promise<void>((resolve) => {
    const synth = window.speechSynthesis;
    // Chrome can leave speech paused after the tab slept; this wakes it.
    if (synth.paused) synth.resume();
    let left = times;
    const limit = window.setTimeout(resolve, Math.min(60_000, 4000 + words.length * 120 * times));
    const finished = () => { left -= 1; if (left <= 0) { window.clearTimeout(limit); resolve(); } };
    let told = false;
    for (let i = 0; i < times; i++) {
      const utterance = new SpeechSynthesisUtterance(words);
      utterance.lang = voice?.lang ?? (language === "kn" ? "kn-IN" : "en-IN");
      utterance.rate = rate;
      if (voice) utterance.voice = voice;
      utterance.onend = finished;
      utterance.onerror = (event) => {
        if (event.error === "not-allowed" && !told) { told = true; onRefused?.(); }
        finished();
      };
      synth.speak(utterance);
    }
  });
}

let line: Promise<void> = Promise.resolve();

/**
 * Says the text with the office's settings, after any alert still being said. Kannada words need a Kannada voice; a
 * computer without one says the English suggested wording instead (`english` gives that text), so an alert is never
 * silent or garbled. `onStart` runs when this text's turn comes (after any alert ahead of it in line).
 */
export function speak(
  text: string,
  v: Pick<VoiceSettings, "language" | "rate" | "repeat" | "chime"> & { gender?: VoiceGender },
  english?: string,
  onStart?: () => void,
): Promise<void> {
  if (!canSpeak()) return Promise.resolve();
  const run = async () => {
    onStart?.();
    const voices = await loadVoices();
    const gender = v.gender ?? "female";
    let language: VoiceLanguage = v.language;
    let words = text;
    let voice = voiceFor(voices, language, gender);
    if (language === "kn" && !voice) {
      language = "en";
      words = english ?? text;
      voice = voiceFor(voices, "en", gender);
    }
    if (v.chime && (await chime())) await wait(CHIME_MS + AFTER_CHIME_MS);
    await sayAll(words, v.repeat, voice, language, v.rate, () => sayAtFirstClick(() => void speak(text, v, english, onStart)));
  };
  line = line.then(run, run);
  return line;
}

export { SUGGESTED_WORDING };

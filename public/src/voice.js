// Short voice read-outs via the browser's speechSynthesis (no network, no keys).
export const canSpeak = () => 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

/** Speak text. Returns false if no voice matches the language (so the UI can say so). */
export function speak(text, lang = 'en') {
  if (!canSpeak() || !text) return false;
  const bcp = lang === 'hi' ? 'hi-IN' : 'en-IN';
  const u = new SpeechSynthesisUtterance(text);
  u.lang = bcp;
  u.rate = 0.95;
  const voices = window.speechSynthesis.getVoices();
  const norm = (v) => v.lang.replace('_', '-').toLowerCase();
  const voice =
    voices.find((v) => norm(v) === bcp.toLowerCase()) || voices.find((v) => norm(v).startsWith(lang));
  if (voice) u.voice = voice;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
  // Voices can load late; only report "missing" when the list is populated and nothing matches.
  return !!voice || voices.length === 0;
}

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
}

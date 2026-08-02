/** Minimal view of the Web Speech API (not in lib.dom). */
interface SpeechRec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SRCtor = new () => SpeechRec;

/** Reported to the caller, which owns the wording (this module has no copy). */
export type VoiceError = { kind: 'denied' } | { kind: 'failed'; detail: string };

interface VoiceOptions {
  onError: (e: VoiceError) => void;
  /** Recognition locale, read at the start of each capture. */
  lang: () => string;
}

/** Dictation via the Web Speech API; hides the button where unsupported. */
export function wireVoice(btn: HTMLElement | null, input: HTMLTextAreaElement | null, opts: VoiceOptions): void {
  if (!btn || !input) return;
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor };
  const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!SR) {
    btn.style.display = 'none';
    return;
  }

  let rec: SpeechRec | null = null;
  btn.addEventListener('click', () => {
    if (rec) {
      rec.stop(); // second tap ends the capture; onend cleans up
      return;
    }
    rec = new SR();
    rec.lang = opts.lang();
    rec.continuous = true;
    rec.interimResults = true;
    // Append rather than replace, so anything already typed survives.
    const base = input.value ? input.value.replace(/\s*$/, '') + ' ' : '';
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i]?.[0]?.transcript ?? '';
      input.value = base + text;
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') opts.onError({ kind: 'denied' });
      else if (e.error !== 'no-speech' && e.error !== 'aborted') opts.onError({ kind: 'failed', detail: e.error });
    };
    rec.onend = () => {
      btn.classList.remove('rec');
      rec = null;
      input.focus();
    };
    btn.classList.add('rec');
    try {
      rec.start();
    } catch {
      btn.classList.remove('rec');
      rec = null;
    }
  });
}

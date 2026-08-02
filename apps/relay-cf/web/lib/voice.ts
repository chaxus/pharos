/** Web Speech API 的最小类型视图 (lib.dom 未收录)。 */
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

/** 上报给调用方的错误种类 (文案由调用方按当前语言决定，本模块不含任何文案)。 */
export type VoiceError = { kind: 'denied' } | { kind: 'failed'; detail: string };

export interface VoiceOptions {
  onError: (e: VoiceError) => void;
  /** 识别语种，取当前界面语言;每次开始识别时求值。 */
  lang: () => string;
}

/**
 * 语音输入 (Web Speech API;不支持的浏览器隐藏按钮)。
 * 本模块不依赖任何 UI 库，也不含文案。
 */
export function wireVoice(btnId: string, inputId: string, opts: VoiceOptions): void {
  const btn = document.getElementById(btnId);
  const input = document.getElementById(inputId) as HTMLTextAreaElement | null;
  if (!btn || !input) return;
  type SRCtor = new () => SpeechRec;
  const SR =
    (window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: SRCtor }).webkitSpeechRecognition;
  if (!SR) {
    btn.style.display = 'none';
    return;
  }
  let rec: SpeechRec | null = null;
  btn.addEventListener('click', () => {
    if (rec) {
      rec.stop(); // 再点一次 = 结束，onend 里收尾
      return;
    }
    rec = new SR();
    rec.lang = opts.lang();
    rec.continuous = true;
    rec.interimResults = true;
    // 追加而不是覆盖：识别期间已有内容保留在前面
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

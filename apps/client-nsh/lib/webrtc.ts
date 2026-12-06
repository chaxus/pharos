/**
 * WebRTC receive side for host screen frames.
 *
 * Host offers a PeerConnection with a DataChannel named `screen`. JPEG frames
 * arrive as JSON `{ t:"jpeg", w, h, b64 }` — never through the Durable Object.
 * Uses feature detection so native nsh targets without RTCPeerConnection stay usable.
 */

export type MediaSignal = {
  kind?: string;
  sdp?: string;
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  stub?: boolean;
  capture?: { ok?: boolean; width?: number; height?: number };
  transport?: string;
  channel?: string;
  status?: string;
  pc?: string;
};

export type JpegFrame = { width: number; height: number; dataUrl: string };

type IceOut = {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
};

export type ScreenSessionOpts = {
  onIce: (ice: IceOut) => void;
  onAnswer: (sdp: string) => void;
  onFrame: (frame: JpegFrame) => void;
  onStatus: (note: string) => void;
  onError: (err: string) => void;
};

/** Minimal PeerConnection surface — nsh targets may lack DOM lib types. */
type PeerConnectionLike = {
  connectionState: string;
  onicecandidate: ((ev: { candidate: IceCandidateLike | null }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  ondatachannel: ((ev: { channel: DataChannelLike }) => void) | null;
  addEventListener: (type: 'datachannel', listener: (ev: { channel: DataChannelLike }) => void) => void;
  setRemoteDescription: (desc: { type: string; sdp: string }) => Promise<void>;
  createAnswer: () => Promise<{ sdp?: string }>;
  setLocalDescription: (desc: { sdp?: string }) => Promise<void>;
  addIceCandidate: (init: { candidate: string; sdpMid?: string; sdpMLineIndex?: number }) => Promise<void>;
  close: () => void;
};

type IceCandidateLike = {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
};

type DataChannelLike = {
  label: string;
  binaryType: string;
  onmessage: ((msg: { data: unknown }) => void) | null;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  addEventListener: {
    (type: 'message', listener: (msg: { data: unknown }) => void): void;
    (type: 'open' | 'close', listener: () => void): void;
  };
};

type PeerConnectionCtor = new (config: { iceServers: { urls: string }[] }) => PeerConnectionLike;

function rtcCtor(): PeerConnectionCtor | null {
  const g = globalThis as { RTCPeerConnection?: PeerConnectionCtor };
  return typeof g.RTCPeerConnection === 'function' ? g.RTCPeerConnection : null;
}

export function webrtcAvailable(): boolean {
  return rtcCtor() !== null;
}

export class ScreenSession {
  private pc: PeerConnectionLike | null = null;
  private opts: ScreenSessionOpts;
  private closed = false;
  private pendingIce: MediaSignal[] = [];

  constructor(opts: ScreenSessionOpts) {
    this.opts = opts;
  }

  async handleSignal(signal: MediaSignal): Promise<void> {
    if (this.closed) return;
    const kind = signal.kind ?? '';
    if (kind === 'offer') {
      if (signal.stub) {
        this.opts.onStatus('stub offer (host PC pending)');
        return;
      }
      await this.acceptOffer(String(signal.sdp ?? ''));
      const queued = this.pendingIce.splice(0);
      for (const ice of queued) await this.addIce(ice);
      const cap = signal.capture;
      if (cap?.ok) {
        this.opts.onStatus(`offer · ${cap.width}x${cap.height} · ${signal.transport ?? 'webrtc'}`);
      } else {
        this.opts.onStatus('offer received');
      }
      return;
    }
    if (kind === 'ice') {
      if (!this.pc) {
        this.pendingIce.push(signal);
        return;
      }
      await this.addIce(signal);
      return;
    }
    if (kind === 'status') {
      this.opts.onStatus(String(signal.status ?? signal.pc ?? 'status'));
      return;
    }
  }

  private async acceptOffer(sdp: string): Promise<void> {
    const Ctor = rtcCtor();
    if (!Ctor) {
      this.opts.onError('RTCPeerConnection unavailable on this target');
      return;
    }
    if (!sdp) {
      this.opts.onError('empty offer sdp');
      return;
    }
    await this.closePc();
    const pc = new Ctor({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    this.pc = pc;

    pc.onicecandidate = (ev) => {
      const c = ev.candidate;
      if (!c) return;
      this.opts.onIce({
        candidate: c.candidate,
        sdpMid: c.sdpMid,
        sdpMLineIndex: c.sdpMLineIndex,
      });
    };

    pc.onconnectionstatechange = () => {
      this.opts.onStatus(`pc · ${pc.connectionState}`);
    };

    pc.addEventListener('datachannel', (ev) => {
      const dc = ev.channel;
      if (dc.label !== 'screen') return;
      dc.binaryType = 'arraybuffer';
      dc.addEventListener('message', (msg) => {
        try {
          const text = typeof msg.data === 'string' ? msg.data : new TextDecoder().decode(msg.data as ArrayBuffer);
          const parsed = JSON.parse(text) as {
            t?: string;
            w?: number;
            h?: number;
            b64?: string;
          };
          if (parsed.t !== 'jpeg' || !parsed.b64) return;
          this.opts.onFrame({
            width: Number(parsed.w ?? 0),
            height: Number(parsed.h ?? 0),
            dataUrl: `data:image/jpeg;base64,${parsed.b64}`,
          });
        } catch {
          /* ignore malformed frames */
        }
      });
      dc.addEventListener('open', () => this.opts.onStatus('datachannel open'));
      dc.addEventListener('close', () => this.opts.onStatus('datachannel closed'));
    });

    await pc.setRemoteDescription({ type: 'offer', sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (answer.sdp) this.opts.onAnswer(answer.sdp);
  }

  private async addIce(signal: MediaSignal): Promise<void> {
    if (!this.pc || !signal.candidate) return;
    try {
      await this.pc.addIceCandidate({
        candidate: signal.candidate,
        sdpMid: signal.sdpMid ?? undefined,
        sdpMLineIndex: signal.sdpMLineIndex == null ? undefined : Number(signal.sdpMLineIndex),
      });
    } catch (e) {
      this.opts.onError(e instanceof Error ? e.message : String(e));
    }
  }

  private async closePc(): Promise<void> {
    if (!this.pc) return;
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
    this.pc = null;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.closePc();
  }
}

export function mediaSignal(
  sessionId: string,
  signal: Record<string, unknown>,
): {
  v: 1;
  type: 'media.signal';
  payload: { sessionId: string; signal: Record<string, unknown> };
} {
  return { v: 1, type: 'media.signal', payload: { sessionId, signal } };
}

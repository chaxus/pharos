/**
 * SessionHost —— 用 Claude Agent SDK 在本机托管一个 tether 会话。
 *
 * 一个 tether 会话 = 一串 SDK 轮次(首轮 query,后续轮 resume sdkSessionId)。
 * 轮次串行:上一轮没跑完时来的 task.msg 排队,跑完接着跑。
 * 权限:canUseTool 回调挂起 → 上报 permission 事件 → 等网页上的人拍板 → 放行/拒绝。
 */
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { SessionEvent } from '@alixex/tether-protocol';
import type { ResolvedPermission } from './claude-settings.ts';

/** SDK 消息的最小结构视图(只取我们要用的字段,避免绑死具体版本的类型导出)。 */
interface SdkContentBlock {
  type: string;
  text?: string;
  name?: string;
  input?: unknown;
  /** tool_use 块自带的 id;tool_result 块用 tool_use_id 回指它 */
  id?: string;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

interface SdkMessage {
  type: string;
  subtype?: string;
  session_id?: string;
  message?: { content?: SdkContentBlock[] };
  result?: string;
  total_cost_usd?: number;
  duration_ms?: number;
}

interface ActiveQuery {
  interrupt(): Promise<unknown>;
  [Symbol.asyncIterator](): AsyncIterator<SdkMessage>;
}

/** 权限请求挂多久没人管就自动拒绝(人在外面,可能看到通知又走开了)。 */
const PERMISSION_TIMEOUT_MS = 30 * 60_000;

export interface SessionHostOptions {
  sessionId: string;
  cwd: string;
  /** 无需批准即可放行的工具(只读类默认全开,写/执行类走网页批准)。 */
  allowedTools: string[];
  /** 已解析好的权限模式(来源见 claude-settings.ts:tether 配置 > 本机 local > 本机 user)。 */
  perm: ResolvedPermission;
  emit: (event: SessionEvent) => void;
  /** 复活旧会话时传入之前记下的 SDK session id,首轮即 resume。 */
  initialSdkSessionId?: string;
  /** 拿到/更新 SDK session id 时回调(CLI 侧落盘,支撑跨重启续聊)。 */
  onSdkSession?: (sdkSessionId: string) => void;
}

export class SessionHost {
  readonly sessionId: string;
  readonly cwd: string;
  private readonly allowedTools: string[];
  private readonly perm: ResolvedPermission;
  private readonly emit: (event: SessionEvent) => void;
  private readonly onSdkSession: ((sdkSessionId: string) => void) | undefined;
  private sdkSessionId: string | undefined;
  private active: ActiveQuery | null = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly pendingPerms = new Map<string, (allow: boolean) => void>();
  /** 只有 stop() 推进;用来作废"停止那一刻还排在队里"的轮次。 */
  private epoch = 0;

  constructor(opts: SessionHostOptions) {
    this.sessionId = opts.sessionId;
    this.cwd = opts.cwd;
    this.allowedTools = opts.allowedTools;
    this.perm = opts.perm;
    this.emit = opts.emit;
    this.onSdkSession = opts.onSdkSession;
    this.sdkSessionId = opts.initialSdkSessionId;
  }

  /**
   * 追加一轮(首轮或后续消息)。串行排队,立即返回。
   *
   * 记下当前 epoch:只有 stop() 会推进 epoch,所以连发几条消息互不影响,
   * 而"停止那一刻还排在队里"的轮次会因 epoch 对不上被丢弃。
   *
   * (最早写成 `++this.generation`,结果连发两条时第一条被第二条作废——
   *  单测直接抓到。stop 才是作废的理由,发消息不是。)
   */
  enqueue(prompt: string): void {
    const epoch = this.epoch;
    this.chain = this.chain.then(() => this.runTurn(prompt, epoch)).catch(() => {});
  }

  decide(requestId: string, allow: boolean): void {
    const resolve = this.pendingPerms.get(requestId);
    if (resolve) {
      this.pendingPerms.delete(requestId);
      resolve(allow);
    }
  }

  /** 中断当前轮次,并作废此刻还排在队里的旧轮次;之后新发的消息不受影响。 */
  async stop(): Promise<void> {
    this.epoch++;
    // 挂着的权限请求按"拒绝"落地,否则 SDK 轮次永远悬着
    for (const [id, resolve] of this.pendingPerms) {
      this.pendingPerms.delete(id);
      resolve(false);
    }
    try {
      await this.active?.interrupt();
    } catch {
      /* 已结束就算了 */
    }
    this.emit({ kind: 'status', status: 'interrupted', ts: Date.now() });
  }

  private async runTurn(prompt: string, epoch: number): Promise<void> {
    // 排队期间被 stop 掉了:丢弃,并把状态收敛掉,免得网页一直转圈
    if (epoch !== this.epoch) {
      this.emit({ kind: 'status', status: 'interrupted', ts: Date.now() });
      return;
    }
    this.emit({ kind: 'status', status: 'running', ts: Date.now() });
    const started = Date.now();
    try {
      const q = query({
        prompt,
        options: {
          cwd: this.cwd,
          resume: this.sdkSessionId,
          allowedTools: this.allowedTools,
          // 显式传本机解析出来的权限模式:光靠 SDK 自己读 settings 是不够的——
          // 提权模式(bypassPermissions 等)会被 SDK 的信任过滤丢掉,
          // 且 bypassPermissions 不配 allowDangerouslySkipPermissions 会静默回落成 default,
          // 症状就是"本机明明免批准,远程还一直问"。详见 claude-settings.ts。
          permissionMode: this.perm.mode,
          ...(this.perm.allowDangerouslySkipPermissions ? { allowDangerouslySkipPermissions: true } : {}),
          canUseTool: async (toolName: string, input: unknown) => {
            const requestId = crypto.randomUUID();
            this.emit({
              kind: 'permission',
              req: { requestId, tool: toolName, summary: summarize(toolName, input) },
              ts: Date.now(),
            });
            // 加超时:人可能看完手机就忘了批,没有超时的话这一轮会永远悬着,
            // 会话在看板上永远停在"等批准",而且 SDK 侧的子进程也一直占着。
            const allow = await new Promise<boolean>((resolve) => {
              const timer = setTimeout(() => {
                if (this.pendingPerms.delete(requestId)) resolve(false);
              }, PERMISSION_TIMEOUT_MS);
              this.pendingPerms.set(requestId, (v) => {
                clearTimeout(timer);
                resolve(v);
              });
            });
            this.emit({ kind: 'decision', requestId, allow, ts: Date.now() });
            return allow
              ? { behavior: 'allow' as const, updatedInput: input as Record<string, unknown> }
              : { behavior: 'deny' as const, message: '用户在 tether 网页上拒绝了' };
          },
        },
      }) as unknown as ActiveQuery;
      this.active = q;

      for await (const msg of q) {
        if (msg.type === 'system' && msg.subtype === 'init' && msg.session_id) {
          this.setSdkSession(msg.session_id);
        } else if (msg.type === 'assistant') {
          for (const block of msg.message?.content ?? []) {
            if (block.type === 'text' && block.text?.trim()) {
              this.emit({ kind: 'text', text: block.text, ts: Date.now() });
            } else if (block.type === 'tool_use' && block.name) {
              this.emit({
                kind: 'tool',
                tool: block.name,
                summary: summarize(block.name, block.input),
                id: block.id,
                ts: Date.now(),
              });
            }
          }
        } else if (msg.type === 'user') {
          // 工具结果以 user 消息回来(标准 Anthropic 格式的 tool_result 块)
          for (const block of msg.message?.content ?? []) {
            if (block.type !== 'tool_result') continue;
            this.emit({
              kind: 'toolResult',
              id: block.tool_use_id,
              ok: !block.is_error,
              output: flattenToolOutput(block.content),
              ts: Date.now(),
            });
          }
        } else if (msg.type === 'result') {
          if (msg.session_id) this.setSdkSession(msg.session_id);
          this.emit({
            kind: 'result',
            ok: msg.subtype === 'success',
            summary: (msg.result ?? '').slice(0, 2000),
            costUsd: msg.total_cost_usd,
            durationMs: msg.duration_ms ?? Date.now() - started,
            ts: Date.now(),
          });
        }
      }
    } catch (e) {
      // 被 stop 打断时 SDK 也会抛,那是预期内的,别报成错误
      if (epoch === this.epoch) {
        this.emit({
          kind: 'status',
          status: 'error',
          detail: e instanceof Error ? e.message : String(e),
          ts: Date.now(),
        });
      }
    } finally {
      this.active = null;
    }
  }

  private setSdkSession(id: string): void {
    if (this.sdkSessionId !== id) {
      this.sdkSessionId = id;
      this.onSdkSession?.(id);
    }
  }
}

/**
 * 工具结果落到网页前先截断:Read 一个大文件、跑一次全量测试,输出可能是几十万字符。
 * 手机上看不了那么多,中转的历史预算也扛不住(见 hub.ts 的 1 MiB 单帧上限)。
 */
const TOOL_RESULT_CAP = 4000;

/** tool_result 的 content 可能是字符串,也可能是内容块数组;统一压成一段文本。 */
function flattenToolOutput(content: unknown): string {
  let text: string;
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    text = content
      .map((b) => {
        const blk = b as { type?: string; text?: string };
        return blk.type === 'text' ? (blk.text ?? '') : `[${blk.type ?? 'block'}]`;
      })
      .join('\n');
  } else {
    text = content == null ? '' : JSON.stringify(content);
  }
  return text.length > TOOL_RESULT_CAP ? text.slice(0, TOOL_RESULT_CAP) + '\n…[输出已截断]' : text;
}

/** 把工具调用压成一行人能看懂的摘要(网页权限卡片和工具行都用它)。 */
function summarize(tool: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  if (typeof i.command === 'string') return i.command;
  if (typeof i.file_path === 'string') return String(i.file_path);
  if (typeof i.pattern === 'string') return String(i.pattern);
  if (typeof i.url === 'string') return String(i.url);
  const s = JSON.stringify(i);
  return s.length > 200 ? s.slice(0, 200) + '…' : s;
}

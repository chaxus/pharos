/**
 * SessionHost —— 用 Claude Agent SDK 在本机托管一个 tether 会话。
 *
 * 一个 tether 会话 = 一串 SDK 轮次(首轮 query,后续轮 resume sdkSessionId)。
 * 轮次串行:上一轮没跑完时来的 task.msg 排队,跑完接着跑。
 * 权限:canUseTool 回调挂起 → 上报 permission 事件 → 等网页上的人拍板 → 放行/拒绝。
 */
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { SessionEvent } from '@tether/protocol';

/** SDK 消息的最小结构视图(只取我们要用的字段,避免绑死具体版本的类型导出)。 */
interface SdkMessage {
  type: string;
  subtype?: string;
  session_id?: string;
  message?: { content?: Array<{ type: string; text?: string; name?: string; input?: unknown }> };
  result?: string;
  total_cost_usd?: number;
  duration_ms?: number;
}

interface ActiveQuery {
  interrupt(): Promise<unknown>;
  [Symbol.asyncIterator](): AsyncIterator<SdkMessage>;
}

export interface SessionHostOptions {
  sessionId: string;
  cwd: string;
  /** 无需批准即可放行的工具(只读类默认全开,写/执行类走网页批准)。 */
  allowedTools: string[];
  /**
   * 不设 = 跟随设备本地 Claude 配置(SDK 默认加载 user/project/local settings,
   * 本机 permissions.defaultMode / allow 规则原样生效——本机免批的远程也免批)。
   * 设了则强制覆盖,如 'default' = 所有未放行工具都推到网页批准。
   */
  permissionMode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk';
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
  private readonly permissionMode: SessionHostOptions['permissionMode'];
  private readonly emit: (event: SessionEvent) => void;
  private readonly onSdkSession: ((sdkSessionId: string) => void) | undefined;
  private sdkSessionId: string | undefined;
  private active: ActiveQuery | null = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly pendingPerms = new Map<string, (allow: boolean) => void>();
  private stopped = false;

  constructor(opts: SessionHostOptions) {
    this.sessionId = opts.sessionId;
    this.cwd = opts.cwd;
    this.allowedTools = opts.allowedTools;
    this.permissionMode = opts.permissionMode;
    this.emit = opts.emit;
    this.onSdkSession = opts.onSdkSession;
    this.sdkSessionId = opts.initialSdkSessionId;
  }

  /** 追加一轮(首轮或后续消息)。串行排队,立即返回。 */
  enqueue(prompt: string): void {
    this.chain = this.chain.then(() => this.runTurn(prompt)).catch(() => {});
  }

  decide(requestId: string, allow: boolean): void {
    const resolve = this.pendingPerms.get(requestId);
    if (resolve) {
      this.pendingPerms.delete(requestId);
      resolve(allow);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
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

  private async runTurn(prompt: string): Promise<void> {
    if (this.stopped) return;
    this.emit({ kind: 'status', status: 'running', ts: Date.now() });
    const started = Date.now();
    try {
      const q = query({
        prompt,
        options: {
          cwd: this.cwd,
          resume: this.sdkSessionId,
          allowedTools: this.allowedTools,
          // 不传 permissionMode = 尊重本机 claude 配置(见 SessionHostOptions 注释);
          // canUseTool 只兜"本机配置仍会询问"的那部分,推到网页批准
          ...(this.permissionMode ? { permissionMode: this.permissionMode } : {}),
          canUseTool: async (toolName: string, input: unknown) => {
            const requestId = crypto.randomUUID();
            this.emit({
              kind: 'permission',
              req: { requestId, tool: toolName, summary: summarize(toolName, input) },
              ts: Date.now(),
            });
            const allow = await new Promise<boolean>((resolve) => this.pendingPerms.set(requestId, resolve));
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
                ts: Date.now(),
              });
            }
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
      if (!this.stopped) {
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

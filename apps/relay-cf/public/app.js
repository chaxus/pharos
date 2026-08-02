/**
 * tether 网页端 —— 无构建步骤的原生 JS(和 Worker 一起由 CF 托管)。
 * 状态两份:devices 快照 (列表页)+ 当前会话事件流 (会话页)。
 * 消息类型见 packages/protocol/src/control.ts。
 */
const $ = (id) => document.getElementById(id);
const state = {
  ws: null,
  devices: [],
  /** 当前打开的会话;null = 列表页 */
  sess: null, // { sessionId, deviceId, cwd, title }
  taskDevice: null,
  previewDevice: null,
  backoff: 1000,
};

// ── 登录 ────────────────────────────────────────────────────────────────
async function ensureAuth() {
  const r = await fetch('/api/me');
  if (r.status === 204) return connect();
  $('login-layer').classList.add('show');
}
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await fetch('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: $('login-key').value }),
  });
  if (r.status === 204) {
    $('login-layer').classList.remove('show');
    connect();
  } else {
    $('login-err').textContent = '密钥不对';
  }
});

// ── WebSocket ───────────────────────────────────────────────────────────
let reconnectTimer = null;
function connect() {
  clearTimeout(reconnectTimer);
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?role=web`);
  state.ws = ws;
  ws.onopen = () => {
    state.backoff = 1000;
    $('conn').classList.add('on');
    // 重连成功:清掉"断线"提示,重放历史找回真实状态
    if (state.sess) {
      setWorking(null);
      send({ t: 'sess.load', sessionId: state.sess.sessionId });
    }
  };
  ws.onmessage = (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    handle(msg);
  };
  ws.onclose = () => {
    $('conn').classList.remove('on');
    if (state.sess) setWorking('offline');
    reconnectTimer = setTimeout(connect, state.backoff);
    state.backoff = Math.min(state.backoff * 2, 15000);
  };
}
// 手机切后台浏览器会掐 WS;回到前台立刻重连,不等退避计时
document.addEventListener('visibilitychange', () => {
  if (
    !document.hidden &&
    state.ws &&
    state.ws.readyState !== WebSocket.OPEN &&
    state.ws.readyState !== WebSocket.CONNECTING
  ) {
    state.backoff = 1000;
    connect();
  }
});
function send(msg) {
  if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify(msg));
  else {
    toast('连接断开，正在重连…');
    if (state.sess) setWorking('offline');
  }
}

// ── 会话状态条(发送后"在干嘛"一目了然) ──────────────────────────────────
const WORKING_TEXT = {
  sent: '已发送，等待设备响应…',
  run: '正在执行…',
  perm: '等待你批准（见上方卡片）',
  offline: '连接断开，重连中…',
};
function setWorking(mode) {
  const el = $('working');
  if (!mode) return el.classList.remove('show', 'warn');
  $('working-text').textContent = WORKING_TEXT[mode];
  el.classList.add('show');
  el.classList.toggle('warn', mode === 'offline' || mode === 'perm');
}

function handle(msg) {
  switch (msg.t) {
    case 'snapshot':
      state.devices = msg.devices;
      renderDevices();
      // 会话页开着时,用快照里的权威状态校准状态条(防事件丢失导致的悬挂)
      if (state.sess) {
        const s = msg.devices.flatMap((d) => d.sessions).find((s) => s.sessionId === state.sess.sessionId);
        if (s) setWorking(s.status === 'running' ? 'run' : s.status === 'waiting' ? 'perm' : null);
      }
      break;
    case 'sess.event':
      if (state.sess && msg.sessionId === state.sess.sessionId) appendEvent(msg.event);
      break;
    case 'sess.history':
      if (state.sess && msg.sessionId === state.sess.sessionId) {
        $('feed').innerHTML = '';
        msg.events.forEach(appendEvent);
      }
      break;
    case 'error':
      toast(msg.message);
      break;
  }
}

// ── 设备列表 ────────────────────────────────────────────────────────────
function renderDevices() {
  const root = $('devices');
  root.innerHTML = '';
  if (!state.devices.length) {
    root.innerHTML = `<div style="color:var(--dim);text-align:center;padding:48px 20px">
      还没有设备。在每台 Mac 上跑:<br><code style="color:var(--fg)">npx tether</code></div>`;
    return;
  }
  for (const d of state.devices) {
    const card = document.createElement('div');
    card.className = 'device';
    const head = document.createElement('div');
    head.className = 'device-head';
    head.innerHTML = `<div class="dot ${d.online ? 'on' : ''}"></div><div class="name"></div>
      <div class="actions"><button data-act="preview">预览</button><button class="primary" data-act="task">新任务</button></div>`;
    head.querySelector('.name').textContent = d.name;
    head.querySelector('[data-act=task]').onclick = () => openTask(d);
    head.querySelector('[data-act=preview]').onclick = () => openPreview(d);
    card.appendChild(head);
    if (!d.sessions.length) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.textContent = '暂无会话';
      card.appendChild(e);
    }
    for (const s of d.sessions) {
      const row = document.createElement('div');
      row.className = 'sess';
      const statusText =
        { running: '运行中', waiting: '等批准', done: '完成', error: '出错', interrupted: '已停止' }[s.status] ??
        s.status;
      row.innerHTML = `<div class="st ${s.status}"></div><div class="t"><div class="title"></div><div class="sub"></div></div>`;
      row.querySelector('.title').textContent = s.title || '(会话)';
      row.querySelector('.sub').textContent = `${statusText} · ${shortPath(s.cwd)} · ${ago(s.updatedAt)}`;
      if (s.status === 'waiting') {
        const b = document.createElement('div');
        b.className = 'badge';
        b.textContent = '需批准';
        row.appendChild(b);
      }
      row.onclick = () => openSession(s);
      card.appendChild(row);
    }
    root.appendChild(card);
  }
}
const shortPath = (p) => (p.length > 34 ? '…' + p.slice(-32) : p);
function ago(ts) {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

// ── 新任务 ──────────────────────────────────────────────────────────────
function openTask(device) {
  state.taskDevice = device;
  $('task-device').textContent = device.name;
  const sel = $('task-proj');
  sel.innerHTML = '';
  for (const p of device.projects) {
    const o = document.createElement('option');
    o.value = p;
    o.textContent = shortPath(p);
    sel.appendChild(o);
  }
  const custom = document.createElement('option');
  custom.value = '';
  custom.textContent = device.projects.length ? '(手动输入)' : '(无预设目录,手动输入)';
  sel.appendChild(custom);
  $('task-layer').classList.add('show');
}
$('task-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const cwd = $('task-cwd').value.trim() || $('task-proj').value;
  const prompt = $('task-prompt').value.trim();
  if (!cwd) return toast('先选或填项目目录');
  if (!prompt) return toast('说点什么吧');
  const sessionId = crypto.randomUUID();
  send({ t: 'task.new', sessionId, deviceId: state.taskDevice.id, cwd, prompt });
  $('task-layer').classList.remove('show');
  $('task-prompt').value = '';
  openSession({ sessionId, deviceId: state.taskDevice.id, cwd, title: prompt.slice(0, 80) });
  setWorking('sent');
});

// ── 预览 ────────────────────────────────────────────────────────────────
function openPreview(device) {
  state.previewDevice = device;
  $('preview-device').textContent = device.name;
  $('preview-layer').classList.add('show');
}
$('preview-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const port = Number($('preview-port').value || '5173');
  if (!port) return toast('端口不对');
  window.open(`/p/${encodeURIComponent(state.previewDevice.id)}/${port}/`, '_blank');
});

// ── 会话视图 ────────────────────────────────────────────────────────────
function openSession(s) {
  state.sess = s;
  $('sess-title').textContent = s.title || '(会话)';
  $('sess-sub').textContent = `${deviceName(s.deviceId)} · ${shortPath(s.cwd)}`;
  $('feed').innerHTML = '';
  setWorking(null);
  $('sess-layer').classList.add('show');
  send({ t: 'sess.load', sessionId: s.sessionId });
}
const deviceName = (id) => state.devices.find((d) => d.id === id)?.name ?? id;

function appendEvent(ev) {
  const feed = $('feed');
  // 状态条跟着事件走:user/tool/decision → 执行中;permission → 等批准;result/终态 → 收起
  if (ev.kind === 'user' || ev.kind === 'tool' || ev.kind === 'decision') setWorking('run');
  else if (ev.kind === 'permission') setWorking('perm');
  else if (ev.kind === 'result') setWorking(null);
  else if (ev.kind === 'status') setWorking(ev.status === 'running' ? 'run' : null);
  let el;
  switch (ev.kind) {
    case 'user':
      el = div('ev user', ev.text);
      break;
    case 'text':
      el = div('ev text', ev.text);
      break;
    case 'tool':
      el = div('ev tool', `⚙ ${ev.tool}  ${ev.summary}`);
      break;
    case 'permission': {
      el = document.createElement('div');
      el.className = 'ev perm';
      el.dataset.reqId = ev.req.requestId;
      el.innerHTML = `<div class="q">请求使用 ${escapeHtml(ev.req.tool)}</div><div class="cmd"></div>
        <div class="btns"><button class="denyb">拒绝</button><button class="allow">允许</button></div>`;
      el.querySelector('.cmd').textContent = ev.req.summary;
      el.querySelector('.allow').onclick = () => decide(ev.req.requestId, true, el);
      el.querySelector('.denyb').onclick = () => decide(ev.req.requestId, false, el);
      break;
    }
    case 'decision': {
      const perm = feed.querySelector(`[data-req-id="${ev.requestId}"]`);
      if (perm) {
        perm.classList.add('decided');
        perm.querySelector('.q').textContent = ev.allow ? '✓ 已允许' : '✕ 已拒绝';
      }
      return;
    }
    case 'status':
      if (ev.status === 'error' && ev.detail) el = div('ev meta', `出错:${ev.detail}`);
      else if (ev.status === 'interrupted') el = div('ev meta', '已停止');
      else return;
      break;
    case 'result': {
      const cost = ev.costUsd != null ? ` · $${ev.costUsd.toFixed(3)}` : '';
      const dur = ev.durationMs != null ? ` · ${Math.round(ev.durationMs / 1000)}s` : '';
      el = div('ev meta', `${ev.ok ? '✓ 完成' : '✕ 失败'}${dur}${cost}`);
      break;
    }
    default:
      return;
  }
  feed.appendChild(el);
  feed.scrollTop = feed.scrollHeight;
}
function div(cls, text) {
  const el = document.createElement('div');
  el.className = cls;
  el.textContent = text;
  return el;
}
function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

function decide(requestId, allow, el) {
  send({ t: 'perm.decision', deviceId: state.sess.deviceId, sessionId: state.sess.sessionId, requestId, allow });
  el.classList.add('decided');
  el.querySelector('.q').textContent = allow ? '✓ 已允许' : '✕ 已拒绝';
}

$('msg-send').onclick = sendMsg;
$('msg-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) sendMsg();
});
function sendMsg() {
  const text = $('msg-input').value.trim();
  if (!text || !state.sess) return;
  send({ t: 'task.msg', deviceId: state.sess.deviceId, sessionId: state.sess.sessionId, prompt: text });
  const input = $('msg-input');
  input.value = '';
  input.style.height = '';
  setWorking('sent');
}

// ── 输入框自适应高度(超过一行自动长高,上限见 CSS max-height) ──────────────
function autosize(el) {
  const grow = () => {
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  };
  el.addEventListener('input', grow);
  return grow;
}
autosize($('msg-input'));
autosize($('task-prompt'));
$('sess-stop').onclick = () => {
  if (state.sess) send({ t: 'task.stop', deviceId: state.sess.deviceId, sessionId: state.sess.sessionId });
};

// ── 语音输入(Web Speech API;iOS Safari 14.5+ / Chrome 均可,不支持则隐藏按钮) ──
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function setupVoice(btnId, inputId) {
  const btn = $(btnId);
  const input = $(inputId);
  if (!SR) {
    btn.style.display = 'none';
    return;
  }
  let rec = null;
  btn.onclick = () => {
    if (rec) {
      rec.stop(); // 再点一次 = 结束,onend 里收尾
      return;
    }
    rec = new SR();
    rec.lang = navigator.language || 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    // 追加而不是覆盖:识别期间已有内容保留在前面
    const base = input.value ? input.value.replace(/\s*$/, '') + ' ' : '';
    rec.onresult = (e) => {
      let text = '';
      for (const r of e.results) text += r[0].transcript;
      input.value = base + text;
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('麦克风权限被拒绝');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') toast(`语音识别出错:${e.error}`);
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
  };
}
setupVoice('msg-mic', 'msg-input');
setupVoice('task-mic', 'task-prompt');

// 关闭层
document.querySelectorAll('[data-close]').forEach((b) => {
  b.onclick = () => {
    $(b.dataset.close).classList.remove('show');
    if (b.dataset.close === 'sess-layer') state.sess = null;
  };
});

let toastTimer;
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// PWA:注册 service worker(支持"添加到主屏幕"、断网打开壳)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

ensureAuth();

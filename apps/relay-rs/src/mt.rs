//! 多租户中转：外部 OIDC 身份 + per-device 令牌 + 按 sub 隔离路由 + 并发槽（用完即放）。
//!
//! 身份来源：
//!   web   —— 外部 IdP 签发的 JWT，中转本地 RS256 验签（见 oidc.rs）；归属键 = `sub`。
//!            浏览器给 WebSocket 设不了 header → WS 走 `?token=`、HTTP API 走 `Authorization: Bearer`。
//!            本地开发用 `TETHER_DEV_USER` 覆盖（免 IdP）。
//!   agent —— 查询串里的 per-device 令牌，查 DB → (sub, deviceId, name)。
//!
//! 隔离：web 只看得到/连得上自己名下的设备；session 绑定发起它的 web 连接，pty.* 不跨用户。
//! 管理员：`ADMIN_SUBS` 允许名单（标准 OIDC 的 access token 里没有角色，故放中转侧）
//!         或 break-glass 的 `ADMIN_TOKEN` 头。

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};

use crate::db::{Db, DeviceRow};
use crate::oidc::{Identity, Oidc};

type Tx = UnboundedSender<Message>;

fn text<T: Serialize>(v: &T) -> Message {
    Message::Text(serde_json::to_string(v).unwrap_or_default().into())
}

#[derive(Serialize, Clone)]
struct Device {
    id: String,
    name: String,
    online: bool,
}

struct WebConn {
    tx: Tx,
    user: String,
}
struct AgentEntry {
    conn_id: u64,
    user: String,
    name: String,
    tx: Tx,
}
struct Session {
    web_id: u64,
    device_id: String,
}

pub struct MtState {
    db: Db,
    oidc: Option<Oidc>,        // None = 纯 dev_user 模式（无 IdP）
    admin_subs: HashSet<String>, // 管理员 sub 允许名单
    admin_token: String,       // break-glass；空则禁用
    dev_user: Option<String>,
    max_users: usize,
    max_concurrent: usize,
    max_devices: usize,
    next_id: AtomicU64,
    webs: Mutex<HashMap<u64, WebConn>>,
    agents: Mutex<HashMap<String, AgentEntry>>, // deviceId → agent
    sessions: Mutex<HashMap<String, Session>>,  // sid → session
    active: Mutex<HashMap<String, u32>>,        // sub → 活跃 web 连接引用计数（并发槽池）
}

impl MtState {
    fn id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    fn device_list(&self, user: &str) -> Vec<Device> {
        self.agents
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, a)| a.user == user)
            .map(|(id, a)| Device { id: id.clone(), name: a.name.clone(), online: true })
            .collect()
    }

    fn broadcast_devices(&self, user: &str) {
        let devices = self.device_list(user);
        let payload = json!({ "t": "devices", "devices": devices });
        for w in self.webs.lock().unwrap().values() {
            if w.user == user {
                let _ = w.tx.send(text(&payload));
            }
        }
    }

    /// 占用一个并发槽；同一用户多标签页共享一槽（引用计数）。满则返回 false。
    fn acquire_slot(&self, sub: &str) -> bool {
        let mut a = self.active.lock().unwrap();
        if let Some(c) = a.get_mut(sub) {
            *c += 1;
            return true;
        }
        if a.len() >= self.max_concurrent {
            return false;
        }
        a.insert(sub.to_string(), 1);
        true
    }

    /// 最后一个连接断开时释放槽位（用完即放）。
    fn release_slot(&self, sub: &str) {
        let mut a = self.active.lock().unwrap();
        if let Some(c) = a.get_mut(sub) {
            *c -= 1;
            if *c == 0 {
                a.remove(sub);
            }
        }
    }
}

fn env_usize(k: &str, d: usize) -> usize {
    std::env::var(k).ok().and_then(|s| s.parse().ok()).unwrap_or(d)
}

/// 中转配置。`run()` 从环境变量填它；测试直接构造它（不碰进程环境，可并行跑）。
pub struct Config {
    pub db_path: String,
    pub oidc: Option<Oidc>,
    pub admin_subs: HashSet<String>,
    pub admin_token: String,
    pub dev_user: Option<String>,
    pub max_users: usize,
    pub max_concurrent: usize,
    pub max_devices: usize,
    pub web_origin: Option<String>,
    /// 可选：网页静态文件目录（`apps/web/dist`）。设了就由中转顺带托管，
    /// 于是「一个二进制 = 全部」——不需要另外部署前端，也就不需要跨域和 CORS。
    pub web_dir: Option<String>,
}

/// 由配置装出完整 Router（含 CORS）。DB 打不开视为致命。
pub fn build_router(cfg: Config) -> Router {
    let db = Db::open(&cfg.db_path).unwrap_or_else(|e| {
        eprintln!("打开 DB 失败：{e}");
        std::process::exit(1);
    });

    // 本地开发：把 TETHER_DEV_USER 直接建档，免走登录。
    if let Some(u) = &cfg.dev_user {
        let _ = db.ensure_user(u, u, cfg.max_users);
    }

    let max_concurrent = cfg.max_concurrent;
    let state = Arc::new(MtState {
        db,
        oidc: cfg.oidc,
        admin_subs: cfg.admin_subs,
        admin_token: cfg.admin_token,
        dev_user: cfg.dev_user,
        max_users: cfg.max_users,
        max_concurrent,
        max_devices: cfg.max_devices,
        next_id: AtomicU64::new(1),
        webs: Mutex::new(HashMap::new()),
        agents: Mutex::new(HashMap::new()),
        sessions: Mutex::new(HashMap::new()),
        active: Mutex::new(HashMap::new()),
    });

    // 跨域：网页在 term.example.com、中转在云端。用 Bearer 令牌（非 cookie）故不需 allow_credentials。
    let cors = match cfg.web_origin {
        Some(origin) => CorsLayer::new()
            .allow_origin(origin.parse::<HeaderValue>().expect("WEB_ORIGIN 非法"))
            .allow_methods(Any)
            .allow_headers(Any),
        None => CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any),
    };

    let mut router = Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/me", get(me_handler))
        .route("/ws", get(ws_handler))
        // 设备自助：登录用户自己建/删属于自己的设备令牌（受 MAX_DEVICES_PER_USER 配额）。
        .route("/devices", get(list_own_devices).post(add_own_device))
        .route("/devices/{id}", delete(del_own_device))
        // 管理：ADMIN_SUBS 名单内的 sub，或 break-glass 的 X-Admin-Token。
        .route("/admin/users", get(admin_list_users))
        .route("/admin/users/{sub}", delete(admin_del_user))
        .route("/admin/devices", get(admin_list_devices).post(admin_add_device))
        .route("/admin/devices/{id}", delete(admin_del_device));

    // 顺带托管网页：未命中上面任何路由的请求都落到静态目录。
    // 网页是 SPA，深链接（如 OIDC 回调）也要回 index.html，所以 ServeDir 再兜一层 ServeFile。
    if let Some(dir) = &cfg.web_dir {
        let index = std::path::Path::new(dir).join("index.html");
        if !index.exists() {
            eprintln!("⚠️  WEB_DIR={dir} 下没有 index.html —— 先跑 pnpm build:web");
        }
        router = router.fallback_service(ServeDir::new(dir).fallback(ServeFile::new(index)));
    }

    router.layer(cors).with_state(state)
}

pub async fn run(port: u16, db_path: String) {
    let admin_token = std::env::var("ADMIN_TOKEN").unwrap_or_default(); // 可选 break-glass
    let dev_user = std::env::var("TETHER_DEV_USER").ok().filter(|s| !s.is_empty());
    let max_users = env_usize("MAX_USERS", 20);
    let max_concurrent = env_usize("MAX_CONCURRENT", 20);
    let max_devices = env_usize("MAX_DEVICES_PER_USER", 20);
    // 管理员 = sub 允许名单（逗号分隔）。标准 OIDC access token 里没有角色，故门禁放中转侧。
    let admin_subs: HashSet<String> = std::env::var("ADMIN_SUBS")
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();

    // 身份：外部 OIDC（OIDC_ISSUER 未设 → None）。没有 IdP 又没有 dev_user 就没人进得来，直接拦下。
    let oidc = Oidc::from_env().await;
    if oidc.is_none() && dev_user.is_none() {
        eprintln!("必须设 OIDC_ISSUER（生产）或 TETHER_DEV_USER（本地开发），否则无人能通过身份校验");
        std::process::exit(1);
    }
    if oidc.is_some() && dev_user.is_some() {
        eprintln!("⚠️  TETHER_DEV_USER 已设：所有请求都会被当成该用户、OIDC 验签被跳过。生产环境务必移除！");
    }
    if let Some(u) = &dev_user {
        println!("本地开发身份 {u} 已建档（跳过 IdP）");
    }

    let app = build_router(Config {
        db_path: db_path.clone(),
        oidc,
        admin_subs,
        admin_token,
        dev_user,
        max_users,
        max_concurrent,
        max_devices,
        web_origin: std::env::var("WEB_ORIGIN").ok().filter(|s| !s.is_empty()),
        web_dir: std::env::var("WEB_DIR").ok().filter(|s| !s.is_empty()),
    });

    // 同源部署时中转只需绑回环、由反代/vite 代理转发（BIND=127.0.0.1）；默认 0.0.0.0。
    let bind = std::env::var("BIND").unwrap_or_else(|_| "0.0.0.0".to_string());
    let listener = tokio::net::TcpListener::bind((bind.as_str(), port)).await.unwrap();
    println!(
        "agents 多租户中转监听 {bind}:{port}（DB={db_path}，上限 用户{max_users}/并发{max_concurrent}/每人设备{max_devices}）"
    );
    axum::serve(listener, app).await.unwrap();
}

// ── 连接入口 ──────────────────────────────────────────────────────────────
async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(q): Query<HashMap<String, String>>,
    State(state): State<Arc<MtState>>,
) -> Response {
    match q.get("role").map(String::as_str).unwrap_or("") {
        "agent" => {
            let token = q.get("token").cloned().unwrap_or_default();
            let Some(dev) = state.db.device_by_token(&token) else {
                return (StatusCode::UNAUTHORIZED, "unknown device token").into_response();
            };
            ws.on_upgrade(move |s| handle_agent(s, state, dev))
        }
        "web" => {
            // 浏览器给 WebSocket 设不了 header → JWT 走 ?token= 查询串（dev_user 覆盖时无需）。
            let Some(id) = identity(&state, q.get("token").map(String::as_str)).await else {
                return (StatusCode::UNAUTHORIZED, "no identity").into_response();
            };
            // 谁能进由 IdP 决定；中转只管配额（首次登录 TOFU 建档）。
            if let Err(e) = state.db.ensure_user(&id.sub, &id.label, state.max_users) {
                return (StatusCode::FORBIDDEN, e).into_response();
            }
            if !state.acquire_slot(&id.sub) {
                return (StatusCode::SERVICE_UNAVAILABLE, "busy: too many active users").into_response();
            }
            ws.on_upgrade(move |s| handle_web(s, state, id.sub))
        }
        _ => (StatusCode::BAD_REQUEST, "bad role").into_response(),
    }
}

/// 登录态：web 启动查"我是谁 / 是不是管理员 / 配额多少"。
///
/// WS 握手拿不到 HTTP 状态码，故门禁 UX 靠这个端点；顺带在这里 TOFU 建档，
/// 让"登录后第一件事就是建设备令牌"不必先开一次 WS。
async fn me_handler(State(s): State<Arc<MtState>>, headers: HeaderMap) -> Response {
    let Some(id) = identity(&s, bearer(&headers).as_deref()).await else {
        return (StatusCode::UNAUTHORIZED, "no identity").into_response();
    };
    if let Err(e) = s.db.ensure_user(&id.sub, &id.label, s.max_users) {
        return (StatusCode::FORBIDDEN, e).into_response();
    }
    Json(json!({
        "sub": id.sub,
        "label": id.label,
        "admin": s.admin_subs.contains(&id.sub),
        "maxConcurrent": s.max_concurrent,
        "maxDevices": s.max_devices,
    }))
    .into_response()
}

/// 验 token 得身份。token 来源：HTTP 走 `Authorization: Bearer`、WS 走 `?token=`。
///
/// `TETHER_DEV_USER` 一旦设置就**完全跳过验签**（本地开发用），启动时已打过警告。
async fn identity(state: &MtState, token: Option<&str>) -> Option<Identity> {
    if let Some(u) = &state.dev_user {
        return Some(Identity { sub: u.clone(), label: u.clone() });
    }
    state.oidc.as_ref()?.verify(token?).await
}

/// 取 `Authorization: Bearer <jwt>`。
fn bearer(headers: &HeaderMap) -> Option<String> {
    headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(str::to_string)
}

// ── web 连接处理 ──────────────────────────────────────────────────────────
async fn handle_web(socket: WebSocket, state: Arc<MtState>, user: String) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = unbounded_channel::<Message>();
    let writer = tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            if sink.send(m).await.is_err() {
                break;
            }
        }
    });

    let conn_id = state.id();
    state.webs.lock().unwrap().insert(conn_id, WebConn { tx: tx.clone(), user: user.clone() });

    while let Some(Ok(msg)) = stream.next().await {
        match msg {
            Message::Text(t) => on_web(&state, conn_id, &user, &tx, t.as_str()),
            Message::Close(_) => break,
            _ => {}
        }
    }

    // 断开清理：移除连接、关掉它开的会话、释放并发槽。
    state.webs.lock().unwrap().remove(&conn_id);
    {
        let mut sessions = state.sessions.lock().unwrap();
        let agents = state.agents.lock().unwrap();
        let dead: Vec<String> =
            sessions.iter().filter(|(_, s)| s.web_id == conn_id).map(|(sid, _)| sid.clone()).collect();
        for sid in dead {
            if let Some(s) = sessions.remove(&sid) {
                if let Some(a) = agents.get(&s.device_id) {
                    let _ = a.tx.send(text(&json!({ "t": "pty.close", "sid": sid })));
                }
            }
        }
    }
    state.release_slot(&user);
    writer.abort();
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all_fields = "camelCase")]
enum WebMsg {
    #[serde(rename = "web.hello")]
    Hello,
    #[serde(rename = "pty.open")]
    PtyOpen {
        device_id: String,
        sid: String,
        cols: u32,
        rows: u32,
        #[serde(default)]
        session: Option<String>,
        #[serde(default)]
        cwd: Option<String>,
    },
    #[serde(rename = "pty.input")]
    PtyInput { sid: String, data: String },
    #[serde(rename = "pty.resize")]
    PtyResize { sid: String, cols: u32, rows: u32 },
    #[serde(rename = "pty.close")]
    PtyClose { sid: String },
    #[serde(rename = "ping")]
    Ping,
}

fn on_web(state: &MtState, conn_id: u64, user: &str, tx: &Tx, txt: &str) {
    let Ok(msg) = serde_json::from_str::<WebMsg>(txt) else { return };
    match msg {
        WebMsg::Hello => {
            let _ = tx.send(text(&json!({ "t": "web.ready", "devices": state.device_list(user) })));
        }
        WebMsg::PtyOpen { device_id, sid, cols, rows, session, cwd } => {
            let agents = state.agents.lock().unwrap();
            match agents.get(&device_id) {
                // 归属校验：只能连自己名下的设备。
                Some(a) if a.user == user => {
                    let _ = a.tx.send(text(&json!({
                        "t": "pty.open", "sid": sid, "cols": cols, "rows": rows,
                        "session": session, "cwd": cwd,
                    })));
                    drop(agents);
                    state.sessions.lock().unwrap().insert(sid, Session { web_id: conn_id, device_id });
                }
                _ => {
                    let _ = tx.send(text(&json!({ "t": "error", "sid": sid, "message": "设备离线或无权访问" })));
                }
            }
        }
        WebMsg::PtyInput { sid, data } => {
            forward_to_agent(state, conn_id, &sid, json!({ "t": "pty.input", "sid": sid, "data": data }))
        }
        WebMsg::PtyResize { sid, cols, rows } => {
            forward_to_agent(state, conn_id, &sid, json!({ "t": "pty.resize", "sid": sid, "cols": cols, "rows": rows }))
        }
        WebMsg::PtyClose { sid } => {
            forward_to_agent(state, conn_id, &sid, json!({ "t": "pty.close", "sid": sid }));
            state.sessions.lock().unwrap().remove(&sid);
        }
        WebMsg::Ping => {
            let _ = tx.send(text(&json!({ "t": "pong" })));
        }
    }
}

/// 只转发本 web 连接自己开的 session（防止跨连接注入他人会话）。
fn forward_to_agent(state: &MtState, conn_id: u64, sid: &str, payload: serde_json::Value) {
    let device_id = {
        let sessions = state.sessions.lock().unwrap();
        match sessions.get(sid) {
            Some(s) if s.web_id == conn_id => s.device_id.clone(),
            _ => return,
        }
    };
    if let Some(a) = state.agents.lock().unwrap().get(&device_id) {
        let _ = a.tx.send(text(&payload));
    }
}

// ── agent 连接处理 ────────────────────────────────────────────────────────
async fn handle_agent(socket: WebSocket, state: Arc<MtState>, dev: DeviceRow) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = unbounded_channel::<Message>();
    let writer = tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            if sink.send(m).await.is_err() {
                break;
            }
        }
    });

    let conn_id = state.id();
    let device_id = dev.id.clone();
    let user = dev.user.clone();
    {
        let mut agents = state.agents.lock().unwrap();
        if let Some(prev) = agents.get(&device_id) {
            if prev.conn_id != conn_id {
                let _ = prev.tx.send(Message::Close(None));
            }
        }
        agents.insert(device_id.clone(), AgentEntry { conn_id, user: user.clone(), name: dev.name.clone(), tx: tx.clone() });
    }
    state.broadcast_devices(&user);

    while let Some(Ok(msg)) = stream.next().await {
        match msg {
            Message::Text(t) => on_agent(&state, t.as_str()),
            Message::Close(_) => break,
            _ => {}
        }
    }

    // 断开清理：仅当仍是当前连接时摘除，并通知相关 web 会话退出。
    let mut removed = false;
    {
        let mut agents = state.agents.lock().unwrap();
        if let Some(a) = agents.get(&device_id) {
            if a.conn_id == conn_id {
                agents.remove(&device_id);
                removed = true;
            }
        }
    }
    if removed {
        let mut sessions = state.sessions.lock().unwrap();
        let webs = state.webs.lock().unwrap();
        let dead: Vec<String> =
            sessions.iter().filter(|(_, s)| s.device_id == device_id).map(|(sid, _)| sid.clone()).collect();
        for sid in dead {
            if let Some(s) = sessions.remove(&sid) {
                if let Some(w) = webs.get(&s.web_id) {
                    let _ = w.tx.send(text(&json!({ "t": "pty.exit", "sid": sid, "code": -1 })));
                }
            }
        }
        drop(sessions);
        drop(webs);
        state.broadcast_devices(&user);
    }
    writer.abort();
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all_fields = "camelCase")]
enum AgentMsg {
    #[serde(rename = "agent.hello")]
    Hello, // 身份已由令牌确定，忽略自报字段
    #[serde(rename = "pty.data")]
    PtyData { sid: String, data: String },
    #[serde(rename = "pty.exit")]
    PtyExit { sid: String, code: i32 },
    #[serde(rename = "pong")]
    Pong,
}

fn on_agent(state: &MtState, txt: &str) {
    let Ok(msg) = serde_json::from_str::<AgentMsg>(txt) else { return };
    match msg {
        AgentMsg::Hello => {}
        AgentMsg::PtyData { sid, data } => {
            forward_to_web(state, &sid, json!({ "t": "pty.data", "sid": sid, "data": data }), false)
        }
        AgentMsg::PtyExit { sid, code } => {
            forward_to_web(state, &sid, json!({ "t": "pty.exit", "sid": sid, "code": code }), true)
        }
        AgentMsg::Pong => {}
    }
}

fn forward_to_web(state: &MtState, sid: &str, payload: serde_json::Value, exit: bool) {
    let web_id = state.sessions.lock().unwrap().get(sid).map(|s| s.web_id);
    if let Some(web_id) = web_id {
        if let Some(w) = state.webs.lock().unwrap().get(&web_id) {
            let _ = w.tx.send(text(&payload));
        }
    }
    if exit {
        state.sessions.lock().unwrap().remove(sid);
    }
}

// ── 设备自助（登录用户管自己的设备）────────────────────────────────────────
#[derive(Deserialize)]
struct AddOwnDevice {
    name: String,
}

async fn list_own_devices(State(s): State<Arc<MtState>>, headers: HeaderMap) -> Response {
    let Some(id) = identity(&s, bearer(&headers).as_deref()).await else {
        return (StatusCode::UNAUTHORIZED, "no identity").into_response();
    };
    let online = s.agents.lock().unwrap().keys().cloned().collect::<HashSet<_>>();
    let devs: Vec<_> = s
        .db
        .list_devices(&id.sub)
        .into_iter()
        .map(|(did, name)| json!({ "id": did, "name": name, "online": online.contains(&did) }))
        .collect();
    Json(json!({ "devices": devs, "max": s.max_devices })).into_response()
}

/// 建自己的设备令牌。明文只在这一次响应里出现，之后库里只有 SHA-256。
async fn add_own_device(
    State(s): State<Arc<MtState>>,
    headers: HeaderMap,
    Json(b): Json<AddOwnDevice>,
) -> Response {
    let Some(id) = identity(&s, bearer(&headers).as_deref()).await else {
        return (StatusCode::UNAUTHORIZED, "no identity").into_response();
    };
    if let Err(e) = s.db.ensure_user(&id.sub, &id.label, s.max_users) {
        return (StatusCode::FORBIDDEN, e).into_response();
    }
    match s.db.add_device(&id.sub, &b.name, s.max_devices) {
        Ok((did, token)) => Json(json!({
            "ok": true, "deviceId": did, "token": token,
            "note": "令牌只显示这一次，立即写入该设备 agent 的 .env（DEVICE_TOKEN）",
        }))
        .into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn del_own_device(State(s): State<Arc<MtState>>, headers: HeaderMap, Path(did): Path<String>) -> Response {
    let Some(id) = identity(&s, bearer(&headers).as_deref()).await else {
        return (StatusCode::UNAUTHORIZED, "no identity").into_response();
    };
    match s.db.remove_device_owned(&did, &id.sub) {
        Ok(()) => {
            kick_agent(&s, &did);
            Json(json!({ "ok": true })).into_response()
        }
        Err(e) => (StatusCode::NOT_FOUND, e).into_response(),
    }
}

/// 令牌被吊销后立刻掐掉在线连接（否则已建立的 WS 会一直活着）。
fn kick_agent(state: &MtState, device_id: &str) {
    if let Some(a) = state.agents.lock().unwrap().get(device_id) {
        let _ = a.tx.send(Message::Close(None));
    }
}

// ── admin 接口门禁 ────────────────────────────────────────────────────────
/// 管理员门禁：sub 在 `ADMIN_SUBS` 名单内，或 break-glass 的 X-Admin-Token（ADMIN_TOKEN 非空时）。
async fn check_admin(state: &MtState, headers: &HeaderMap) -> bool {
    if !state.admin_token.is_empty() {
        if let Some(t) = headers.get("X-Admin-Token").and_then(|v| v.to_str().ok()) {
            if t == state.admin_token {
                return true;
            }
        }
    }
    match identity(state, bearer(headers).as_deref()).await {
        Some(id) => state.admin_subs.contains(&id.sub),
        None => false,
    }
}

#[derive(Deserialize)]
struct AddDevice {
    sub: String,
    name: String,
}

async fn admin_list_users(State(s): State<Arc<MtState>>, headers: HeaderMap) -> Response {
    if !check_admin(&s, &headers).await {
        return (StatusCode::UNAUTHORIZED, "admin only").into_response();
    }
    let users: Vec<_> = s
        .db
        .list_users()
        .into_iter()
        .map(|(sub, label)| json!({ "sub": sub, "label": label, "admin": s.admin_subs.contains(&sub) }))
        .collect();
    Json(json!({ "users": users, "count": s.db.user_count(), "max": s.max_users })).into_response()
}

/// 删用户（连带其设备）。注意：IdP 侧不撤的话，该用户下次登录会重新 TOFU 建档。
async fn admin_del_user(State(s): State<Arc<MtState>>, headers: HeaderMap, Path(sub): Path<String>) -> Response {
    if !check_admin(&s, &headers).await {
        return (StatusCode::UNAUTHORIZED, "admin only").into_response();
    }
    for (did, _) in s.db.list_devices(&sub) {
        kick_agent(&s, &did);
    }
    match s.db.remove_user(&sub) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn admin_list_devices(
    State(s): State<Arc<MtState>>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    if !check_admin(&s, &headers).await {
        return (StatusCode::UNAUTHORIZED, "admin only").into_response();
    }
    let sub = q.get("sub").cloned().unwrap_or_default();
    let devs: Vec<_> =
        s.db.list_devices(&sub).into_iter().map(|(id, name)| json!({ "id": id, "name": name })).collect();
    Json(json!({ "devices": devs })).into_response()
}

async fn admin_add_device(State(s): State<Arc<MtState>>, headers: HeaderMap, Json(b): Json<AddDevice>) -> Response {
    if !check_admin(&s, &headers).await {
        return (StatusCode::UNAUTHORIZED, "admin only").into_response();
    }
    match s.db.add_device(&b.sub, &b.name, s.max_devices) {
        Ok((id, token)) => Json(json!({
            "ok": true, "deviceId": id, "token": token,
            "note": "令牌只显示这一次，立即写入该设备 agent 的 .env（DEVICE_TOKEN）",
        }))
        .into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn admin_del_device(State(s): State<Arc<MtState>>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    if !check_admin(&s, &headers).await {
        return (StatusCode::UNAUTHORIZED, "admin only").into_response();
    }
    kick_agent(&s, &id); // 若在线，先踢掉连接
    match s.db.remove_device(&id) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

/**
 * 项目 —— 用户手动添加的「设备上的一个工作目录」，映射到该设备的一个独立 tmux 会话。
 * 存浏览器 localStorage，按 deviceId 归组。会话名用 id（安全 slug），可跨浏览器续同一会话。
 */

export interface Project {
  id: string; // 同时用作 tmux 会话名（安全字符）
  name: string;
  dir: string;
}

const KEY = 'agents.projects';
type Store = Record<string, Project[]>; // deviceId -> projects

function load(): Store {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as Store;
  } catch {
    return {};
  }
}
function save(s: Store): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'proj';

export function getProjects(deviceId: string): Project[] {
  return load()[deviceId] ?? [];
}

export function addProject(deviceId: string, name: string, dir: string): Project {
  const s = load();
  const p: Project = {
    id: `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim(),
    dir: dir.trim(),
  };
  (s[deviceId] ??= []).push(p);
  save(s);
  return p;
}

export function removeProject(deviceId: string, id: string): void {
  const s = load();
  s[deviceId] = (s[deviceId] ?? []).filter((p) => p.id !== id);
  save(s);
}

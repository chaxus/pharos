/**
 * Medic: keep the fleet workbench structurally healthy.
 * Creates missing directories and copies seed files that were deleted, without
 * overwriting anything the owner already edited.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FLEET_HOME, templatesFleetRoot } from './home.ts';

const FLEET_DIRS = [
  'memory',
  'tasks',
  'decisions',
  'decisions/open',
  'decisions/closed',
  'decisions/spool',
  'journal',
  'reports',
  'agents',
  'policies',
  'channels',
] as const;

export type MedicResult = {
  ok: boolean;
  detail: string;
  repaired: string[];
};

function copyMissingTree(src: string, dest: string, repaired: string[], prefix = ''): void {
  if (!existsSync(src)) return;
  const st = statSync(src);
  if (st.isFile()) {
    if (!existsSync(dest)) {
      mkdirSync(join(dest, '..'), { recursive: true });
      cpSync(src, dest);
      repaired.push(prefix || dest);
    }
    return;
  }
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(src)) {
    if (name === '.' || name === '..') continue;
    copyMissingTree(join(src, name), join(dest, name), repaired, prefix ? `${prefix}/${name}` : name);
  }
}

/**
 * One medic pass. Always creates the directory skeleton; when templates are
 * resolvable, fills in missing seed Markdown without clobbering existing files.
 */
export function medicOnce(home = FLEET_HOME): MedicResult {
  const repaired: string[] = [];
  for (const d of FLEET_DIRS) {
    const path = join(home, d);
    if (!existsSync(path)) {
      mkdirSync(path, { recursive: true });
      repaired.push(`${d}/`);
    }
  }

  const templates = templatesFleetRoot();
  if (templates) {
    for (const name of ['config.toml', 'README.md', 'policies', 'memory', 'agents']) {
      copyMissingTree(join(templates, name), join(home, name), repaired, name);
    }
  }

  const need = ['policies/autonomy.md', 'config.json'];
  const missing = need.filter((p) => !existsSync(join(home, p)));
  if (missing.length) {
    const detail =
      repaired.length > 0
        ? `medic: repaired ${repaired.join(', ')}; still missing ${missing.join(', ')} — run \`agents fleet-init\``
        : `medic: missing ${missing.join(', ')} — run \`agents fleet-init\``;
    return { ok: false, detail, repaired };
  }

  const detail = repaired.length > 0 ? `medic: repaired ${repaired.join(', ')}` : 'medic: ok';
  return { ok: true, detail, repaired };
}

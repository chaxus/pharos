/**
 * Provider profiles — named presets a task can be dispatched with.
 *
 * The point of these is to *add* a choice, not to move one. Dispatch without naming a
 * profile and the SDK call carries nothing from this file, so a task runs exactly as it
 * did before profiles existed: on whatever this machine is already set up to use.
 *
 * Naming a profile is the remote equivalent of prefixing one terminal command with
 * `ANTHROPIC_BASE_URL=… claude`, or of `/model` inside a session — a per-invocation choice
 * the machine already supports. That is what separates these from permissions, which are
 * *configuration* the machine owns and agents must never restate. See CLAUDE.md.
 *
 * Keys stay here, on the device. The wire protocol carries only a profile's name, the relay
 * stores only its name, and the browser only ever shows its label: a provider key has no
 * business in a Durable Object or in a page's memory.
 *
 * Scope, learned by overshooting it: running claude under a profile *locally* needs no
 * code from us. Claude Code takes `--settings` as a file path or an inline JSON string —
 *   claude --settings ~/.config/claude-deepseek.json --bare
 * — which does the whole job without touching ~/.claude/settings.json. An `agents exec`
 * subcommand was written here and deleted; it reimplemented a built-in flag. What is not
 * built into anything, and the only reason this file exists, is offering that choice
 * from a phone at dispatch time.
 */

/** One preset, as written in ~/.config/agents/config.json. */
export interface Profile {
  /** Shown in the picker; falls back to the key. */
  label?: string;
  /** Merged over `process.env` for this session's SDK subprocess. */
  env?: Record<string, string>;
  /** Overrides the model for this session only. */
  model?: string;
  /** Optional model names the phone may pick (secondary picker). */
  models?: string[];
}

/** What a resolved profile contributes to the SDK call. */
export interface ProfileOptions {
  env?: Record<string, string>;
  model?: string;
}

/** Names and labels only — this is everything the relay and the browser are allowed to see. */
export function profileSummaries(profiles: Record<string, Profile> | undefined): {
  name: string;
  label: string;
  models?: string[];
}[] {
  return Object.entries(profiles ?? {}).map(([name, p]) => ({
    name,
    label: p.label || name,
    ...(p.models?.length ? { models: [...p.models] } : {}),
  }));
}

/**
 * Resolve a dispatched profile name.
 *
 * An unknown name throws rather than falling back to the machine default. The whole reason
 * to pick one is knowing which provider is about to be billed, and "it quietly ran on your
 * subscription instead" — or worse, the other way round — is precisely the failure nobody
 * notices until the invoice. A loud error on the phone beats a silent substitution.
 */
export function resolveProfile(
  profiles: Record<string, Profile> | undefined,
  name: string,
  modelOverride?: string,
): ProfileOptions {
  const profile = profiles?.[name];
  if (!profile) {
    const known = Object.keys(profiles ?? {});
    throw new Error(
      `Unknown profile "${name}" on this device. ` +
        (known.length ? `Known profiles: ${known.join(', ')}` : 'No profiles are configured on this device'),
    );
  }
  let model = profile.model;
  if (modelOverride != null && modelOverride !== '') {
    const allowed = profile.models?.length ? profile.models : profile.model ? [profile.model] : [];
    if (allowed.length && !allowed.includes(modelOverride) && modelOverride !== profile.model) {
      throw new Error(
        `Unknown model "${modelOverride}" for profile "${name}". ` +
          (allowed.length ? `Known models: ${allowed.join(', ')}` : 'This profile has no models list'),
      );
    }
    model = modelOverride;
  }
  return {
    ...(profile.env ? { env: profile.env } : {}),
    ...(model ? { model } : {}),
  };
}

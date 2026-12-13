/**
 * Centered, minimal sign-in card:
 * - On deployed same-origin Web, hides the Relay URL input behind an optional
 *   "Change server" toggle so visitors see a single clean Access Key prompt.
 * - On native targets (iOS/Android/desktop), shows the Relay URL input directly.
 * - Renders GitHub / Google SSO buttons only when enabled on the Relay (`/api/config`).
 */
import { openUrl, signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { t } from '../lib/i18n';
import type { RelayAuthConfig } from '../lib/relay-api';

export interface LoginPanelProps {
  origin: { (): string; set: (v: string) => void };
  accessKey: { (): string; set: (v: string) => void };
  authConfig: { (): RelayAuthConfig };
  isSameOriginWeb: boolean;
  error: { (): string };
  busy: { (): boolean };
  onSignIn: () => void;
  onStartSso: (provider: 'github' | 'google') => void;
}

export function LoginPanel(props: LoginPanelProps) {
  const showServer = signal(!props.isSameOriginWeb);

  return (
    <View class="w-full max-w-sm gap-5">
      {/* Brand header */}
      <View class="items-center gap-1">
        <Text class="text-2xl font-semibold text-foreground">Pharos</Text>
        <Text class="text-sm text-muted-foreground">{t('connectTitle')}</Text>
      </View>

      {/* Main sign-in card */}
      <View class="rounded-(--radius) border border-border bg-background p-5 gap-4">
        <If when={showServer()}>
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">{t('relayUrl')}</Text>
            <Input
              class="rounded-(--radius) border border-border px-3 py-2 text-foreground"
              value={props.origin()}
              onChange={(e) => props.origin.set(e.value)}
              placeholder="https://pharos.example.com"
            />
          </View>
        </If>

        <View class="gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t('accessKey')}</Text>
          <Input
            class="rounded-(--radius) border border-border px-3 py-2 text-foreground"
            value={props.accessKey()}
            onChange={(e) => props.accessKey.set(e.value)}
            onSubmit={props.onSignIn}
            submitBehavior="submit"
            returnKeyType="go"
            placeholder={t('accessKeyPlaceholder')}
            masked
          />
        </View>

        <If when={props.error() !== ''}>
          <View class="rounded-(--radius) border border-red-500/40 bg-red-500/10 px-3 py-2">
            <Text class="text-xs text-red-500">{props.error()}</Text>
          </View>
        </If>

        <View role="button" onPress={props.onSignIn} class="rounded-(--radius) bg-primary px-4 py-2.5 items-center">
          <Text class="text-sm font-medium text-primary-foreground">{props.busy() ? '…' : t('connect')}</Text>
        </View>

        <If when={props.isSameOriginWeb}>
          <View
            role="button"
            onPress={() => void openUrl(`${props.origin().replace(/\/+$/, '')}/app/passkey.html?mode=login`)}
            class="rounded-(--radius) border border-border px-3 py-2 items-center"
          >
            <Text class="text-xs font-medium text-foreground">Sign in with Passkey (Face ID / Touch ID)</Text>
          </View>
        </If>

        <If when={props.authConfig().githubAuthUrl !== null || props.authConfig().googleAuthUrl !== null}>
          <View class="border-t border-border pt-3 gap-2">
            <If when={props.authConfig().githubAuthUrl !== null}>
              <View
                role="button"
                onPress={() => props.onStartSso('github')}
                class="rounded-(--radius) border border-border px-3 py-2 items-center"
              >
                <Text class="text-xs font-medium text-foreground">{t('signInGithub')}</Text>
              </View>
            </If>
            <If when={props.authConfig().googleAuthUrl !== null}>
              <View
                role="button"
                onPress={() => props.onStartSso('google')}
                class="rounded-(--radius) border border-border px-3 py-2 items-center"
              >
                <Text class="text-xs font-medium text-foreground">{t('signInGoogle')}</Text>
              </View>
            </If>
          </View>
        </If>
      </View>

      {/* Subtle server switcher on same-origin Web */}
      <If when={props.isSameOriginWeb}>
        <View class="flex-row justify-center items-center gap-2">
          <Text class="text-xs text-muted-foreground">{props.origin().replace(/^https?:\/\//, '')}</Text>
          <Text class="text-xs text-muted-foreground">·</Text>
          <View role="button" onPress={() => showServer.set(!showServer())}>
            <Text class="text-xs text-foreground underline">{showServer() ? t('hideServer') : t('changeServer')}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}

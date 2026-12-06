/**
 * Relay connection & multi-account login panel:
 * - Access key sign-in (Owner AGENTS_KEY or built-in sub-account `phk_…` key).
 * - Optional GitHub / Google SSO buttons when configured on the Relay (`/api/config`).
 */
import { Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { t } from '../lib/i18n';
import type { RelayAuthConfig } from '../lib/relay-api';

export interface LoginPanelProps {
  origin: { (): string; set: (v: string) => void };
  accessKey: { (): string; set: (v: string) => void };
  authConfig: { (): RelayAuthConfig };
  onSignIn: () => void;
  onStartSso: (provider: 'github' | 'google') => void;
}

export function LoginPanel(props: LoginPanelProps) {
  return (
    <View class="rounded-(--radius) border border-border p-4 gap-3 mt-2">
      <Text class="text-sm font-medium text-foreground">{t('connectTitle')}</Text>
      <View class="gap-1">
        <Text class="text-xs text-muted-foreground">{t('relayUrl')}</Text>
        <Input
          class="rounded-(--radius) border border-border px-3 py-2 text-foreground"
          value={props.origin()}
          onChange={(e) => props.origin.set(e.value)}
          placeholder="https://pharos.example.com"
        />
      </View>
      <View class="gap-1">
        <Text class="text-xs text-muted-foreground">{t('accessKey')}</Text>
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
      <View class="flex-row justify-end">
        <View role="button" onPress={props.onSignIn} class="rounded-(--radius) bg-primary px-4 py-2">
          <Text class="text-sm font-medium text-primary-foreground">{t('connect')}</Text>
        </View>
      </View>

      <If when={props.authConfig().githubAuthUrl !== null || props.authConfig().googleAuthUrl !== null}>
        <View class="border-t border-border pt-3 flex-row gap-2 flex-wrap">
          <If when={props.authConfig().githubAuthUrl !== null}>
            <View
              role="button"
              onPress={() => props.onStartSso('github')}
              class="rounded-(--radius) border border-border px-3 py-2"
            >
              <Text class="text-xs font-medium text-foreground">{t('signInGithub')}</Text>
            </View>
          </If>
          <If when={props.authConfig().googleAuthUrl !== null}>
            <View
              role="button"
              onPress={() => props.onStartSso('google')}
              class="rounded-(--radius) border border-border px-3 py-2"
            >
              <Text class="text-xs font-medium text-foreground">{t('signInGoogle')}</Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

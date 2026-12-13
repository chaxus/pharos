/**
 * Accounts & Device Pairing panel:
 * - Shows current signed-in identity (Owner vs Sub-Account / SSO account).
 * - Approves RFC 8628 device pairing codes (`agents login`).
 * - Lists and revokes paired devices (`GET /api/devices`, `DELETE /api/devices/:id`).
 * - Owner-only built-in sub-account management (`GET/POST/DELETE /api/accounts`),
 *   minting isolated `phk_…` access keys with zero external SSO required.
 */
import { Clipboard, signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { t } from '../lib/i18n';
import { SecurityPanelSection } from './SecurityPanelSection';
import {
  createSubAccountApi,
  decidePairingCode,
  deleteSubAccountApi,
  fetchPushVapid,
  listPairedDevices,
  listSubAccounts,
  lookupPairingCode,
  mintMagicLinkApi,
  revokePairedDevice,
  type CreatedSubAccountInfo,
  type MintedMagicLink,
  type PairedDeviceInfo,
  type PairingCodeInfo,
  type SubAccountInfo,
} from '../lib/relay-api';

export interface AccessPanelProps {
  origin: { (): string };
  sessionToken: { (): string };
  userId: { (): string };
  isOwner: { (): boolean };
  e2eKey?: { (): string };
  onSaveE2eKey?: (next: string) => void;
}

export function AccessPanel(props: AccessPanelProps) {
  const pairCode = signal('');
  const pairPreview = signal<PairingCodeInfo | null>(null);
  const pairNotice = signal('');
  const pairedDevices = signal<PairedDeviceInfo[]>([]);
  const subAccounts = signal<SubAccountInfo[]>([]);
  const newHandle = signal('');
  const justCreated = signal<CreatedSubAccountInfo | null>(null);
  const copiedKey = signal(false);
  const magicLink = signal<MintedMagicLink | null>(null);
  const copiedMagic = signal(false);
  const pushReady = signal(false);
  const error = signal('');
  const loading = signal(false);

  const loadAll = async () => {
    loading.set(true);
    error.set('');
    try {
      const [devs, accts, vapid] = await Promise.all([
        listPairedDevices(props.origin(), props.sessionToken()),
        props.isOwner() ? listSubAccounts(props.origin(), props.sessionToken()) : Promise.resolve([]),
        fetchPushVapid(props.origin(), props.sessionToken()),
      ]);
      pairedDevices.set(devs);
      subAccounts.set(accts);
      pushReady.set(vapid.configured);
    } catch (e) {
      error.set(e instanceof Error ? e.message : String(e));
    } finally {
      loading.set(false);
    }
  };

  void loadAll();

  const onLookupCode = async () => {
    const code = pairCode().trim();
    if (!code) return;
    error.set('');
    pairNotice.set('');
    try {
      pairPreview.set(await lookupPairingCode(props.origin(), props.sessionToken(), code));
    } catch (e) {
      pairPreview.set(null);
      error.set(e instanceof Error ? e.message : String(e));
    }
  };

  const onDecideCode = async (approve: boolean) => {
    const view = pairPreview();
    if (!view) return;
    error.set('');
    try {
      await decidePairingCode(props.origin(), props.sessionToken(), view.userCode, approve);
      pairPreview.set(null);
      pairCode.set('');
      pairNotice.set(approve ? t('pairingApproved') : t('pairingDenied'));
      void loadAll();
    } catch (e) {
      error.set(e instanceof Error ? e.message : String(e));
    }
  };

  const onRevokeDevice = async (deviceId: string) => {
    error.set('');
    try {
      await revokePairedDevice(props.origin(), props.sessionToken(), deviceId);
      pairedDevices.update((rows) => rows.filter((d) => d.id !== deviceId));
    } catch (e) {
      error.set(e instanceof Error ? e.message : String(e));
    }
  };

  const onCreateAccount = async () => {
    const handle = newHandle().trim();
    if (!handle) return;
    error.set('');
    copiedKey.set(false);
    try {
      const created = await createSubAccountApi(props.origin(), props.sessionToken(), handle);
      justCreated.set(created);
      newHandle.set('');
      void loadAll();
    } catch (e) {
      error.set(e instanceof Error ? e.message : String(e));
    }
  };

  const onDeleteAccount = async (userId: string) => {
    error.set('');
    try {
      await deleteSubAccountApi(props.origin(), props.sessionToken(), userId);
      subAccounts.update((rows) => rows.filter((a) => a.userId !== userId));
      if (justCreated()?.userId === userId) justCreated.set(null);
    } catch (e) {
      error.set(e instanceof Error ? e.message : String(e));
    }
  };

  const onCopyKey = () => {
    const k = justCreated()?.key;
    if (!k) return;
    void Clipboard.writeText(k).catch(() => {});
    copiedKey.set(true);
  };

  const onMintMagicLink = async () => {
    error.set('');
    copiedMagic.set(false);
    try {
      magicLink.set(await mintMagicLinkApi(props.origin(), props.sessionToken()));
    } catch (e) {
      error.set(e instanceof Error ? e.message : String(e));
    }
  };

  const onCopyMagicLink = () => {
    const u = magicLink()?.url;
    if (!u) return;
    void Clipboard.writeText(u).catch(() => {});
    copiedMagic.set(true);
  };

  return (
    <View class="gap-4 pb-6">
      <View class="flex-row justify-between items-center">
        <View class="gap-0.5">
          <Text class="text-base font-semibold text-foreground">{t('accessTitle')}</Text>
          <Text class="text-xs text-muted-foreground">
            {t('currentIdentity')}: {props.userId()} · {props.isOwner() ? t('ownerBadge') : t('subAccountBadge')}
          </Text>
        </View>
        <View role="button" onPress={() => void loadAll()} class="rounded-(--radius) border border-border px-3 py-1.5">
          <Text class="text-xs text-foreground">{loading() ? '…' : t('refresh')}</Text>
        </View>
      </View>

      <If when={error() !== ''}>
        <View class="rounded-(--radius) border border-red-500/50 bg-red-500/10 px-3 py-2">
          <Text class="text-xs text-red-500">{error()}</Text>
        </View>
      </If>

      {/* One-time 60s sign-in link for phone / another browser */}
      <View class="rounded-(--radius) border border-border p-3 gap-2">
        <View class="flex-row justify-between items-center gap-2">
          <View class="flex-1 gap-0.5">
            <Text class="text-sm font-medium text-foreground">{t('magicShareTitle')}</Text>
            <Text class="text-xs text-muted-foreground">{t('magicShareHint')}</Text>
          </View>
          <View role="button" onPress={() => void onMintMagicLink()} class="rounded-(--radius) bg-primary px-3 py-1.5">
            <Text class="text-xs font-medium text-primary-foreground">{t('magicShareBtn')}</Text>
          </View>
        </View>
        <If when={magicLink() !== null}>
          <View class="rounded-(--radius) border border-emerald-500/50 bg-emerald-500/10 p-2.5 gap-2">
            <Text class="text-xs font-mono text-foreground">{magicLink()!.url}</Text>
            <View class="flex-row">
              <View role="button" onPress={onCopyMagicLink} class="rounded-(--radius) bg-primary px-3 py-1">
                <Text class="text-xs font-medium text-primary-foreground">
                  {copiedMagic() ? t('copied') : t('copyLink')}
                </Text>
              </View>
            </View>
          </View>
        </If>
      </View>

      {/* Web Push readiness status */}
      <View class="rounded-(--radius) border border-border p-3 gap-1">
        <Text class="text-sm font-medium text-foreground">{t('pushStatusTitle')}</Text>
        <Text class={pushReady() ? 'text-xs text-emerald-600' : 'text-xs text-muted-foreground'}>
          {pushReady() ? t('pushConfigured') : t('pushNotConfigured')}
        </Text>
      </View>

      {/* Device Pairing (RFC 8628) */}
      <View class="rounded-(--radius) border border-border p-3 gap-2">
        <Text class="text-sm font-medium text-foreground">{t('pairingTitle')}</Text>
        <View class="flex-row gap-2 items-center">
          <View class="flex-1">
            <Input
              class="rounded-(--radius) border border-border px-3 py-2 text-foreground"
              value={pairCode()}
              onChange={(e) => pairCode.set(e.value)}
              onSubmit={() => void onLookupCode()}
              submitBehavior="submit"
              placeholder={t('pairingPlaceholder')}
            />
          </View>
          <View role="button" onPress={() => void onLookupCode()} class="rounded-(--radius) bg-primary px-3 py-2">
            <Text class="text-xs font-medium text-primary-foreground">{t('pairingLookup')}</Text>
          </View>
        </View>

        <If when={pairNotice() !== ''}>
          <Text class="text-xs text-emerald-600">{pairNotice()}</Text>
        </If>

        <If when={pairPreview() !== null}>
          <View class="rounded-(--radius) border border-amber-500/50 bg-amber-500/10 p-3 gap-2">
            <Text class="text-xs font-semibold text-foreground">
              {pairPreview()!.deviceName} ({pairPreview()!.userCode})
            </Text>
            <If when={pairPreview()!.originIp !== null}>
              <Text class="text-xs text-muted-foreground">IP: {pairPreview()!.originIp}</Text>
            </If>
            <View class="flex-row gap-2">
              <View
                role="button"
                onPress={() => void onDecideCode(true)}
                class="rounded-(--radius) bg-primary px-3 py-1.5"
              >
                <Text class="text-xs font-medium text-primary-foreground">{t('pairingApprove')}</Text>
              </View>
              <View
                role="button"
                onPress={() => void onDecideCode(false)}
                class="rounded-(--radius) border border-border px-3 py-1.5"
              >
                <Text class="text-xs text-foreground">{t('pairingDeny')}</Text>
              </View>
            </View>
          </View>
        </If>
      </View>

      {/* Paired Devices */}
      <View class="rounded-(--radius) border border-border p-3 gap-2">
        <Text class="text-sm font-medium text-foreground">
          {t('pairedDevicesTitle')} ({pairedDevices().length})
        </Text>
        <If when={pairedDevices().length === 0}>
          <Text class="text-xs text-muted-foreground">{t('pairedDevicesEmpty')}</Text>
        </If>
        <Each of={pairedDevices()}>
          {(dev) => (
            <View class="flex-row justify-between items-center rounded-(--radius) border border-border/60 px-3 py-2">
              <View class="gap-0.5">
                <Text class="text-xs font-medium text-foreground">{dev().name}</Text>
                <Text class="text-xs text-muted-foreground">{dev().id}</Text>
              </View>
              <View
                role="button"
                onPress={() => void onRevokeDevice(dev().id)}
                class="rounded-(--radius) border border-red-500/40 px-2.5 py-1"
              >
                <Text class="text-xs text-red-500">{t('revoke')}</Text>
              </View>
            </View>
          )}
        </Each>
      </View>

      {/* Owner-only Built-in Sub-Accounts */}
      <If when={props.isOwner()}>
        <View class="rounded-(--radius) border border-border p-3 gap-2.5">
          <View class="gap-0.5">
            <Text class="text-sm font-medium text-foreground">
              {t('subAccountsTitle')} ({subAccounts().length})
            </Text>
            <Text class="text-xs text-muted-foreground">{t('subAccountsHint')}</Text>
          </View>

          <View class="flex-row gap-2 items-center">
            <View class="flex-1">
              <Input
                class="rounded-(--radius) border border-border px-3 py-2 text-foreground"
                value={newHandle()}
                onChange={(e) => newHandle.set(e.value)}
                onSubmit={() => void onCreateAccount()}
                submitBehavior="submit"
                placeholder={t('subAccountHandlePlaceholder')}
              />
            </View>
            <View role="button" onPress={() => void onCreateAccount()} class="rounded-(--radius) bg-primary px-3 py-2">
              <Text class="text-xs font-medium text-primary-foreground">{t('createSubAccount')}</Text>
            </View>
          </View>

          <If when={justCreated() !== null}>
            <View class="rounded-(--radius) border border-emerald-500/50 bg-emerald-500/10 p-3 gap-2">
              <Text class="text-xs font-medium text-foreground">
                {justCreated()!.handle} — {t('subAccountKeyOnce')}
              </Text>
              <Text class="text-xs font-mono text-foreground">{justCreated()!.key}</Text>
              <View class="flex-row">
                <View role="button" onPress={onCopyKey} class="rounded-(--radius) bg-primary px-3 py-1.5">
                  <Text class="text-xs font-medium text-primary-foreground">
                    {copiedKey() ? t('copied') : t('copyKey')}
                  </Text>
                </View>
              </View>
            </View>
          </If>

          <If when={subAccounts().length === 0}>
            <Text class="text-xs text-muted-foreground">{t('subAccountsEmpty')}</Text>
          </If>

          <Each of={subAccounts()}>
            {(acct) => (
              <View class="flex-row justify-between items-center rounded-(--radius) border border-border/60 px-3 py-2">
                <View class="gap-0.5">
                  <Text class="text-xs font-medium text-foreground">{acct().handle}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {acct().userId} · {acct().deviceCount} {t('devices')}
                  </Text>
                </View>
                <View
                  role="button"
                  onPress={() => void onDeleteAccount(acct().userId)}
                  class="rounded-(--radius) border border-red-500/40 px-2.5 py-1"
                >
                  <Text class="text-xs text-red-500">{t('deleteAccount')}</Text>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={Boolean(props.e2eKey && props.onSaveE2eKey)}>
        <SecurityPanelSection
          origin={props.origin}
          sessionToken={props.sessionToken}
          e2eKey={props.e2eKey!}
          onSaveE2eKey={props.onSaveE2eKey!}
        />
      </If>
    </View>
  );
}

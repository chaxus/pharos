/**
 * Single source of truth: re-export wire protocol types directly from packages/protocol
 * so apps/client-nsh can never drift from the relay or device CLI.
 */
export type {
  AgentKind,
  AgentProfileSummary,
  ChoiceRequest,
  DeviceRequest,
  DeviceResponse,
  DeviceSummary,
  FleetListEntry,
  FsEntry,
  HarnessSummary,
  LocalTerminalPane,
  PermissionRequest,
  PlanEntry,
  RelayToWebCtl,
  ScheduledTask,
  SessionEvent,
  SessionStatus,
  SessionSummary,
  TranscriptEntry,
  UsageRecord,
  UsageRow,
  WebToRelayCtl,
  WorktreeInfo,
} from '../../../packages/protocol/src/control';

import type {
  ChoiceRequest,
  PermissionRequest,
  SessionSummary,
  WebToRelayCtl,
} from '../../../packages/protocol/src/control';

export interface NeedsYouItem {
  kind: 'permission' | 'choice';
  deviceId: string;
  deviceName: string;
  session: SessionSummary;
  permission?: PermissionRequest;
  choice?: ChoiceRequest;
}

export interface DispatchPayload {
  deviceId: string;
  harness: string;
  cwd: string;
  prompt: string;
  goal: boolean;
  profile?: string;
  worktree?: boolean;
}

export interface ControlConnection {
  send: (msg: WebToRelayCtl) => void;
  close: () => void;
}

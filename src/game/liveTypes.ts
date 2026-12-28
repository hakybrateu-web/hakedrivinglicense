/**
 * Shared wire types for the TikTok LIVE integration.
 * Imported by the server manager (src/server/tiktok/manager.ts) and by the
 * browser client (src/game/tiktokClient.ts) so both sides always agree on the
 * shape of the queue, priority and gift payloads.
 */

export type LiveSource = "live" | "test";

/** 0 = gift VIP, 1 = like priority, 2 = regular FIFO. */
export type PriorityTier = 0 | 1 | 2;

export interface LiveViewer {
  seq: number;
  key: string;
  userId: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  served: boolean;
  joinedAt: number;
  source: LiveSource;
  secUid?: string;
  tier: PriorityTier;
  qualifiedAt: number;
  likes: number;
  likeEvents: number;
  likeBoosted: boolean;
  giftEvents: number;
  giftDiamonds: number;
  giftComboBest: number;
  badges: string[];
  supercarId: string | null;
  supercarName: string | null;
  supercarCount: number;
  test?: boolean;
}

export type GiftTier = "small" | "medium" | "premium";

export interface GiftOverlay {
  id: number;
  key: string;
  userId: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  giftId: string;
  giftName: string;
  giftIcon: string | null;
  diamonds: number;
  repeatCount: number;
  comboCount: number;
  tier: GiftTier;
  streakable: boolean;
  final: boolean;
  supercarId?: string | null;
  supercarName?: string | null;
  at: number;
}

export interface AdminSettings {
  /** master switch for gift → priority */
  giftEnabled: boolean;
  /** master switch for like → priority */
  likeEnabled: boolean;
  /** optional chat-to-join fallback (disabled by default: only real JOIN events queue people) */
  chatToJoinEnabled: boolean;
  /** cumulative likes required for ONE priority boost */
  likeThreshold: number;
  /** diamonds < smallMax → small gift */
  smallMax: number;
  /** diamonds < mediumMax → medium gift, otherwise premium */
  mediumMax: number;
  /** diamonds >= supercarMin → exclusive supercar reward */
  supercarMin: number;
  /** gift names (lowercase contains) that trigger the rose celebration */
  roseNames: string[];
  /** gift names (lowercase contains) that always unlock a supercar regardless of diamonds */
  supercarGiftNames: string[];
  /** how many exclusive supercars one viewer can win per session */
  maxSupercarsPerViewer: number;
  /** queue paused (the person being served is never interrupted) */
  paused: boolean;
}

export interface QueueSnapshot {
  sessionId: string | null;
  seq: number;
  resetSeq: number;
  epoch: number;
  waiting: LiveViewer[];
  served: number;
  settings: AdminSettings;
  paused: boolean;
}

export interface Diagnostics {
  memberEventsReceived: number;
  chatEventsReceived: number;
  joinsAccepted: number;
  joinsFromChat: number;
  duplicatesIgnored: number;
  missingIdentity: number;
  missingPicture: number;
  lastEventAt: number | null;
  lastJoinAt: number | null;
  lastError: string | null;
  reconnectAttempts: number;
  roomId: string | null;
  viewerCountReported: number | null;
  likeEventsReceived: number;
  giftEventsReceived: number;
  giftsRewarded: number;
  supercarsAwarded: number;
  likeBoostsGranted: number;
  priorityUpgrades: number;
  resets: number;
  replaySuppressed: number;
}

export interface LiveState {
  status: "idle" | "connecting" | "connected" | "reconnecting" | "error" | "disconnected";
  username: string | null;
  sessionId: string | null;
  message: string;
  totalJoins: number;
  waiting: number;
  served: number;
  diagnostics: Diagnostics;
  hasEulerKey: boolean;
  settings: AdminSettings;
  paused: boolean;
  resetSeq: number;
  epoch: number;
}

export const DEFAULT_SETTINGS: AdminSettings = {
  giftEnabled: true,
  likeEnabled: true,
  chatToJoinEnabled: false,
  likeThreshold: 20,
  smallMax: 100,
  mediumMax: 999,
  supercarMin: 1000,
  roseNames: ["rose"],
  supercarGiftNames: [],
  maxSupercarsPerViewer: 1,
  paused: false,
};

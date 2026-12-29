import type { PlatformKey } from "./platforms";

export interface Options {
  caption: string;
  privacy: string;
  title?: string;
  madeForKids?: boolean;
  synthetic?: boolean;
  paidPromotion?: boolean;
  mode?: "direct" | "draft";
  comments?: boolean;
  duet?: boolean;
  stitch?: boolean;
  ownBrand?: boolean;
  branded?: boolean;
  consent?: boolean;
  xCost?: string;
  crosspost?: string;
}

export interface Content {
  title: string;
  targets: { id: string; options: Options }[];
  // Epoch milliseconds. null means publish now, or no deadline respectively.
  scheduledAt: number | null;
  deadline: number | null;
  defer: boolean;
  rights: boolean;
  music: boolean;
  disclosures: boolean;
}

export interface Creator {
  privacy: string[];
  maxDuration: number;
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  username: string;
  nickname?: string;
}
export interface Account {
  id: string;
  provider: PlatformKey;
  handle: string;
  avatar: string | null;
  group: string;
  status: "active" | "needs_reconnect" | "disconnected";
}
export interface Draft {
  /** Load the complete content from /api/draft before editing when true. */
  summary?: boolean;
  id: string;
  revision: number;
  name: string;
  bytes: number;
  media: { width: number; height: number; duration: number };
  content: Partial<Content>;
  createdAt: number;
}
export interface Job {
  id: string;
  draftId: string;
  provider: PlatformKey;
  handle: string;
  title: string;
  status:
    | "scheduled"
    | "queued"
    | "waiting_for_quota"
    | "processing"
    | "needs_reconnect"
    | "awaiting_creator_action"
    | "published"
    | "failed"
    | "cancelled";
  message: string | null;
  providerId: string | null;
  url: string | null;
  scheduledAt: number;
  updatedAt: number;
  retryable: boolean;
}
export interface Workspace {
  previewOnly?: boolean;
  localYouTubeLive?: boolean;
  email: string;
  theme: string;
  accounts: Account[];
  drafts: Draft[];
  jobs: Job[];
  providers: Record<PlatformKey, boolean>;
  storage: boolean;
  quota: { remaining: number; reset: number };
  usage: { published: number; pending: number; drafts: number; bytes: number };
  xCost: string;
  youtubePrivate: boolean;
  tiktokPrivate: boolean;
  tiktokDraft: boolean;
  tiktokDirect: boolean;
  before: string | null;
  jobsBefore: string | null;
}

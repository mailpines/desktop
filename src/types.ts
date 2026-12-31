export interface MailAddress {
  name?: string;
  email: string;
}

export interface WorkspaceUser {
  name: string;
  email: string;
  hasPassword: boolean;
  onboarded: boolean;
  totpEnabled: boolean;
  googleEmail?: string | null;
}

export interface WorkspaceDomain {
  name: string;
  active: boolean;
  checked?: string | null;
  dkim?: string | null;
  challenge?: string | null;
}

export interface WorkspaceAddress {
  address: string;
  target?: string | null;
  mb: number;
  displayName?: string;
  ready: boolean;
  used?: number;
}

export interface DeletedMailbox {
  id: string;
  address: string;
  displayName?: string;
  mb: number;
  deletedAt: string;
  expiresAt: string;
}

export interface PlanSnapshot {
  id: string;
  name: string;
  storageMB: number;
  usedMB?: number;
  maxMailboxes: number;
  maxAliases: number;
  maxDomains: number;
  dailySendLimit?: number;
}

export interface WorkspaceState {
  user: WorkspaceUser | null;
  domains: WorkspaceDomain[];
  addresses: WorkspaceAddress[];
  deletedMailboxes: DeletedMailbox[];
  online: boolean;
  brand?: string;
  shared?: string;
  publicMail?: boolean;
  mailHost?: string;
  spf?: string;
  ses?: boolean;
  plan?: PlanSnapshot;
}

export interface MailFolder {
  mailbox?: string;
  id: string;
  name: string;
  role?: string | null;
  totalEmails: number;
  unreadEmails: number;
}

export interface MailAttachment {
  blobId: string;
  name?: string;
  type?: string;
  size?: number;
  disposition?: string;
  cid?: string;
}

export interface MailMessage {
  mailbox: string;
  id: string;
  threadId?: string | null;
  from: MailAddress[];
  to: MailAddress[];
  replyTo?: MailAddress[];
  subject: string;
  preview: string;
  receivedAt: string;
  keywords: Record<string, boolean>;
  hasAttachment?: boolean;
  mailboxIds?: Record<string, boolean>;
  text?: string;
  html?: string;
  htmlClipped?: boolean;
  attachments?: MailAttachment[];
}

export interface ActiveSession {
  id: string;
  userAgent: string;
  created: string;
  expires: string;
  current: boolean;
}

export interface ApiErrorShape {
  message: string;
  status: number;
  totpRequired?: boolean;
}

export interface ComposeDraft {
  mailbox: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  html?: string;
  replyId?: string;
}

export interface ToastItem {
  id: string;
  kind: "success" | "error" | "info";
  title: string;
  detail?: string;
}

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  downloadUrl: string;
  releaseUrl: string;
  size: number;
  notes: string;
  canSelfReplace: boolean;
}

export interface UpdateProgress {
  stage: "downloading" | "installing";
  pct: number;
  downloaded: number;
  total: number;
  version: string;
}

export type FolderRole =
  | "inbox"
  | "starred"
  | "sent"
  | "drafts"
  | "archive"
  | "junk"
  | "trash";

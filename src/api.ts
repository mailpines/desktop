import { invoke } from "@tauri-apps/api/core";
import type {
  ApiErrorShape,
  MailFolder,
  MailMessage,
  WorkspaceState,
} from "./types";

export const UNIFIED_KEY = "__unified__";

export function parseApiError(err: unknown): ApiErrorShape {
  if (typeof err === "object" && err !== null && "message" in err) {
    const e = err as Partial<ApiErrorShape>;
    return {
      message: String(e.message || "Something went wrong."),
      status: Number(e.status || 0),
      totpRequired: Boolean(e.totpRequired),
    };
  }
  if (typeof err === "string") {
    return { message: err, status: 0 };
  }
  return { message: "Unexpected error. Please try again.", status: 0 };
}

export const api = {
  getSession: () =>
    invoke<{ server: string; authenticated: boolean }>("get_session"),

  login: (server: string, email: string, password: string, code?: string) =>
    invoke<WorkspaceState>("desktop_login", { server, email, password, code }),

  getServerConfig: (server: string) =>
    invoke<{ google?: boolean; brand?: string }>("get_server_config", { server }),

  googleLogin: (server: string) =>
    invoke<WorkspaceState>("desktop_google_login", { server }),

  cancelGoogleLogin: () => invoke<void>("cancel_google_login"),

  logout: () => invoke<void>("desktop_logout"),

  getState: () => invoke<WorkspaceState>("get_workspace_state"),

  listUnlockedMailboxes: (mailboxes: string[]) =>
    invoke<string[]>("list_unlocked_mailboxes", { mailboxes }),

  unlockMailbox: (mailbox: string, password: string) =>
    invoke<{ folders: MailFolder[]; messages: MailMessage[]; total: number }>(
      "unlock_mailbox",
      { mailbox, password }
    ),

  lockMailbox: (mailbox: string) =>
    invoke<void>("lock_mailbox", { mailbox }),

  getCachedMail: (mailbox: string | null, folder: string) =>
    invoke<{ folders: MailFolder[]; messages: MailMessage[] }>(
      "get_cached_mail",
      { mailbox, folder }
    ),

  searchCachedMail: (mailbox: string | null, query: string) =>
    invoke<MailMessage[]>("search_cached_mail", { mailbox, query }),

  getCachedMessage: (mailbox: string, id: string) =>
    invoke<MailMessage | null>("get_cached_message", { mailbox, id }),

  mailList: (
    mailbox: string,
    folder: string,
    search?: string,
    offset?: number
  ) =>
    invoke<{ folders: MailFolder[]; messages: MailMessage[]; total: number }>(
      "mail_list",
      { mailbox, folder, search, offset }
    ),

  mailRead: (mailbox: string, id: string, markSeen: boolean) =>
    invoke<MailMessage>("mail_read", { mailbox, id, markSeen }),

  mailMutate: (
    mailbox: string,
    action: "star" | "seen" | "move",
    id: string,
    opts?: { folder?: string; value?: boolean }
  ) =>
    invoke<{ ok: boolean }>("mail_mutate", {
      mailbox,
      action,
      id,
      folder: opts?.folder,
      value: opts?.value,
    }),

  mailCompose: (params: {
    mailbox: string;
    action: "send" | "draft";
    from: string;
    to: string;
    subject: string;
    body: string;
    html?: string;
    reply?: string;
    fileName?: string;
    data?: string;
  }) => invoke<{ sent?: boolean; saved?: boolean; id?: string }>("mail_compose", params),

  downloadBase64: (mailbox: string, blob: string, fileName: string) =>
    invoke<string>("mail_download_base64", { mailbox, blob, fileName }),

  saveAttachmentToPath: (
    mailbox: string,
    blob: string,
    fileName: string,
    destPath: string
  ) =>
    invoke<void>("save_attachment_to_path", {
      mailbox,
      blob,
      fileName,
      destPath,
    }),

  workspaceApi: <T = Record<string, unknown>>(
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>
  ) => invoke<T>("workspace_api", { method, path, body }),

  checkForUpdate: () => invoke<import("./types").UpdateInfo | null>("check_for_update"),

  installUpdate: (downloadUrl: string, version: string) =>
    invoke<void>("install_update", { downloadUrl, version }),

  updateTrayUnread: (unread: number) =>
    invoke<void>("update_tray_unread", { unread }),
};

export function senderLabel(from?: { name?: string; email: string }[]): string {
  const first = from?.[0];
  if (!first) return "Unknown sender";
  return first.name?.trim() || first.email || "Unknown sender";
}

export function senderEmail(from?: { name?: string; email: string }[]): string {
  return from?.[0]?.email || "";
}

export function initialsFrom(label: string): string {
  const cleaned = label.replace(/<[^>]*>/g, "").trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

const AVATAR_PALETTE = [
  "#F6D400",
  "#FD6502",
  "#22C55E",
  "#38BDF8",
  "#A78BFA",
  "#FB7185",
  "#F59E0B",
  "#14B8A6",
];

export function accentFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function formatShortTime(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  const sameYear = date.getFullYear() === now.getFullYear();
  if (sameYear) {
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "2-digit",
  });
}

export function formatFullTime(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function daysRemaining(expiresIso: string): string {
  const diff = new Date(expiresIso).getTime() - Date.now();
  if (Number.isNaN(diff) || diff <= 0) return "Expiring soon";
  const hours = Math.floor(diff / 3600000);
  if (hours < 24) return `${Math.max(1, hours)}h left`;
  const days = Math.ceil(hours / 24);
  return `${days}d left`;
}

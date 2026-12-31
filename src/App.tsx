import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  CheckCircle2,
  Download,
  FileText,
  Forward,
  Globe,
  Inbox,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  Plus,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  accentFor,
  api,
  formatBytes,
  formatFullTime,
  formatShortTime,
  initialsFrom,
  parseApiError,
  senderEmail,
  senderLabel,
  UNIFIED_KEY,
} from "./api";
import { CommandPalette } from "./components/CommandPalette";
import { ComposerModal } from "./components/ComposerModal";
import { EmailBody } from "./components/EmailBody";
import { LoginView } from "./components/LoginView";
import { Titlebar } from "./components/Titlebar";
import { UnlockModal } from "./components/UnlockModal";
import { UpdateBanner } from "./components/UpdateBanner";
import { DrawerTab, WorkspaceDrawer } from "./components/WorkspaceDrawer";
import { playSunDrop } from "./sound";
import type {
  ComposeDraft,
  FolderRole,
  MailAttachment,
  MailFolder,
  MailMessage,
  ToastItem,
  UpdateInfo,
  UpdateProgress,
  WorkspaceState,
} from "./types";

const FOLDERS: { role: FolderRole; label: string; icon: React.ReactNode }[] = [
  { role: "inbox", label: "Inbox", icon: <Inbox size={16} /> },
  { role: "starred", label: "Starred", icon: <Star size={16} /> },
  { role: "sent", label: "Sent", icon: <Send size={16} /> },
  { role: "drafts", label: "Drafts", icon: <FileText size={16} /> },
  { role: "archive", label: "Archive", icon: <Archive size={16} /> },
  { role: "junk", label: "Spam", icon: <ShieldAlert size={16} /> },
  { role: "trash", label: "Trash", icon: <Trash2 size={16} /> },
];

export default function App() {
  const [booting, setBooting] = useState(true);
  const [serverUrl, setServerUrl] = useState("https://mailpines.trqsh.uz");
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);

  // Mailbox & folder state
  const [unlocked, setUnlocked] = useState<string[]>([]);
  const [activeMailbox, setActiveMailbox] = useState<string>(UNIFIED_KEY);
  const [activeFolder, setActiveFolder] = useState<FolderRole>("inbox");
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [messages, setMessages] = useState<MailMessage[]>([]);
  const [selectedMsg, setSelectedMsg] = useState<MailMessage | null>(null);
  const [loadingMsg, setLoadingMsg] = useState(false);
  const [sseMap, setSseMap] = useState<Record<string, boolean>>({});
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState("");

  // Filtering & search
  const [searchText, setSearchText] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "unread" | "starred">("all");
  const [offlineHits, setOfflineHits] = useState<MailMessage[] | null>(null);

  // Modals & drawers
  const [unlockTarget, setUnlockTarget] = useState<string | null>(null);
  const [composerDraft, setComposerDraft] = useState<ComposeDraft | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [lightboxImg, setLightboxImg] = useState<{ name: string; src: string } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const pushToast = useCallback(
    (kind: ToastItem["kind"], title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, kind, title, detail }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  useEffect(() => {
    document.documentElement.dataset.theme = "dark";
  }, []);

  const mailboxes = useMemo(
    () => (workspace?.addresses || []).filter((a) => !a.target && a.ready),
    [workspace]
  );

  const unlockedSet = useMemo(() => new Set(unlocked), [unlocked]);

  const sseConnected = useMemo(
    () => Object.values(sseMap).some(Boolean),
    [sseMap]
  );

  const refreshWorkspace = useCallback(async () => {
    const st = await api.getState();
    setWorkspace(st);
    const mbs = (st.addresses || [])
      .filter((a) => !a.target && a.ready)
      .map((a) => a.address);
    const readyUnlocked = await api.listUnlockedMailboxes(mbs);
    setUnlocked(readyUnlocked);
    return { st, readyUnlocked };
  }, []);

  // Boot session from OS Keychain
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const sess = await api.getSession();
        if (!mounted) return;
        setServerUrl(sess.server);
        if (sess.authenticated) {
          const { readyUnlocked } = await refreshWorkspace();
          if (mounted && readyUnlocked.length === 1) {
            setActiveMailbox(readyUnlocked[0]);
          }
        }
      } catch {
        setWorkspace(null);
      } finally {
        if (mounted) setBooting(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [refreshWorkspace]);

  // Hydrate instantly from SQLite cache, then sync live from server
  const hydrateFromCache = useCallback(
    async (mailboxKey: string, folder: FolderRole) => {
      if (!unlocked.length) {
        setMessages([]);
        setFolders([]);
        return;
      }
      try {
        const cached = await api.getCachedMail(
          mailboxKey === UNIFIED_KEY ? null : mailboxKey,
          folder
        );
        setFolders(cached.folders);
        setMessages(cached.messages);
        const totalInboxUnread = cached.folders
          .filter((f) => f.role === "inbox")
          .reduce((sum, f) => sum + (f.unreadEmails || 0), 0);
        void api.updateTrayUnread(totalInboxUnread);
      } catch {
        // Ignore cache miss on first launch
      }
    },
    [unlocked]
  );

  const syncMailboxFolder = useCallback(
    async (mailboxKey: string, folder: FolderRole, quiet = false) => {
      if (!unlocked.length) {
        setMessages([]);
        setFolders([]);
        return;
      }

      // 1. Instant local SQLite hydration (<2ms)
      await hydrateFromCache(mailboxKey, folder);

      // 2. Fresh HTTP/2 JMAP sync in parallel
      try {
        const targets =
          mailboxKey === UNIFIED_KEY
            ? unlocked
            : unlockedSet.has(mailboxKey)
              ? [mailboxKey]
              : [];
        if (!targets.length) return;

        await Promise.allSettled(
          targets.map((mb) => api.mailList(mb, folder, undefined, 0))
        );

        await hydrateFromCache(mailboxKey, folder);
      } catch (err) {
        if (!quiet) {
          pushToast("error", "Sync paused", parseApiError(err).message);
        }
      }
    },
    [unlocked, unlockedSet, pushToast, hydrateFromCache]
  );

  useEffect(() => {
    if (!workspace) return;
    void syncMailboxFolder(activeMailbox, activeFolder);
  }, [workspace, activeMailbox, activeFolder, unlocked, syncMailboxFolder]);

  // Listen to zero-latency Rust SSE push events, auto-updater events, and System Tray triggers
  useEffect(() => {
    const un1 = listen<{ mailbox: string }>("mail:synced", (ev) => {
      // Rust already upserted fresh messages into SQLite — read in <1ms with zero extra HTTP call!
      if (activeFolder === "inbox") {
        void hydrateFromCache(activeMailbox, activeFolder);
      } else if (
        activeMailbox === UNIFIED_KEY ||
        activeMailbox === ev.payload.mailbox
      ) {
        void syncMailboxFolder(activeMailbox, activeFolder, true);
      }
    });
    const un2 = listen<{ mailbox: string; connected: boolean }>(
      "sse:status",
      (ev) => {
        setSseMap((prev) => ({
          ...prev,
          [ev.payload.mailbox]: ev.payload.connected,
        }));
      }
    );
    const un3 = listen("tray:compose", () => {
      openCompose();
    });
    const un4 = listen<UpdateInfo>("app:update-available", (ev) => {
      setAvailableUpdate(ev.payload);
    });
    const un5 = listen<UpdateProgress>("app:update-progress", (ev) => {
      setUpdateProgress(ev.payload);
    });
    const un6 = listen<{ mailbox: string; from: string; subject: string }>(
      "mail:new-incoming",
      (ev) => {
        playSunDrop();
        if (document.hasFocus()) {
          pushToast("info", ev.payload.from, ev.payload.subject);
        }
      }
    );

    // Silently refresh when the window regains focus (e.g. after PC sleep)
    const onFocus = () => {
      if (workspace && unlocked.length > 0) {
        void syncMailboxFolder(activeMailbox, activeFolder, true);
      }
    };
    window.addEventListener("focus", onFocus);

    return () => {
      window.removeEventListener("focus", onFocus);
      un1.then((f) => f()).catch(() => {});
      un2.then((f) => f()).catch(() => {});
      un3.then((f) => f()).catch(() => {});
      un4.then((f) => f()).catch(() => {});
      un5.then((f) => f()).catch(() => {});
      un6.then((f) => f()).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, activeMailbox, activeFolder, hydrateFromCache, syncMailboxFolder, unlocked]);

  // Instant <5ms SQLite FTS5 search as user types
  useEffect(() => {
    const q = searchText.trim();
    if (!q) {
      setOfflineHits(null);
      return;
    }
    let alive = true;
    api
      .searchCachedMail(activeMailbox === UNIFIED_KEY ? null : activeMailbox, q)
      .then((rows) => {
        if (alive) setOfflineHits(rows);
      })
      .catch(() => {
        if (alive) setOfflineHits([]);
      });
    return () => {
      alive = false;
    };
  }, [searchText, activeMailbox]);

  const displayedMessages = useMemo(() => {
    const base = offlineHits !== null ? offlineHits : messages;
    return base.filter((m) => {
      if (filterMode === "unread") return !m.keywords?.["$seen"];
      if (filterMode === "starred") return Boolean(m.keywords?.["$flagged"]);
      return true;
    });
  }, [offlineHits, messages, filterMode]);

  const openMessage = useCallback(
    async (msg: MailMessage) => {
      // Optimistically render cached copy immediately
      setSelectedMsg(msg);
      const cachedFull = await api.getCachedMessage(msg.mailbox, msg.id).catch(() => null);
      if (cachedFull && (cachedFull.text || cachedFull.html)) {
        setSelectedMsg(cachedFull);
      }

      const unread = !msg.keywords?.["$seen"];
      if (unread) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id && m.mailbox === msg.mailbox
              ? { ...m, keywords: { ...m.keywords, $seen: true } }
              : m
          )
        );
      }

      setLoadingMsg(!cachedFull?.text && !cachedFull?.html);
      try {
        const fresh = await api.mailRead(msg.mailbox, msg.id, unread);
        setSelectedMsg({ ...fresh, mailbox: msg.mailbox });
      } catch (err) {
        if (!cachedFull?.text && !cachedFull?.html) {
          pushToast("error", "Could not load message", parseApiError(err).message);
        }
      } finally {
        setLoadingMsg(false);
      }
    },
    [pushToast]
  );

  const mutateMessage = useCallback(
    async (
      msg: MailMessage,
      action: "star" | "seen" | "move",
      opts?: { folder?: FolderRole; value?: boolean }
    ) => {
      // Optimistic local UI update
      if (action === "star") {
        const val = Boolean(opts?.value);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id && m.mailbox === msg.mailbox
              ? { ...m, keywords: { ...m.keywords, $flagged: val } }
              : m
          )
        );
        if (selectedMsg?.id === msg.id && selectedMsg?.mailbox === msg.mailbox) {
          setSelectedMsg((cur) =>
            cur ? { ...cur, keywords: { ...cur.keywords, $flagged: val } } : cur
          );
        }
      } else if (action === "seen") {
        const val = Boolean(opts?.value);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id && m.mailbox === msg.mailbox
              ? { ...m, keywords: { ...m.keywords, $seen: val } }
              : m
          )
        );
        if (selectedMsg?.id === msg.id && selectedMsg?.mailbox === msg.mailbox) {
          setSelectedMsg((cur) =>
            cur ? { ...cur, keywords: { ...cur.keywords, $seen: val } } : cur
          );
        }
      } else if (action === "move") {
        setMessages((prev) =>
          prev.filter((m) => !(m.id === msg.id && m.mailbox === msg.mailbox))
        );
        if (selectedMsg?.id === msg.id && selectedMsg?.mailbox === msg.mailbox) {
          setSelectedMsg(null);
        }
      }

      try {
        await api.mailMutate(msg.mailbox, action, msg.id, opts);
        if (action === "move") {
          pushToast(
            "info",
            opts?.folder === "trash"
              ? "Moved to Trash"
              : opts?.folder === "archive"
                ? "Archived"
                : `Moved to ${opts?.folder}`
          );
        }
      } catch (err) {
        pushToast("error", "Action failed", parseApiError(err).message);
        void syncMailboxFolder(activeMailbox, activeFolder, true);
      }
    },
    [selectedMsg, pushToast, syncMailboxFolder, activeMailbox, activeFolder]
  );

  const openCompose = useCallback(
    (overrides?: Partial<ComposeDraft>) => {
      const targetMb =
        overrides?.mailbox ||
        (activeMailbox !== UNIFIED_KEY && unlockedSet.has(activeMailbox)
          ? activeMailbox
          : unlocked[0]);
      if (!targetMb) {
        if (mailboxes[0]) {
          setUnlockTarget(mailboxes[0].address);
        } else {
          setDrawerTab("mailboxes");
        }
        return;
      }
      setComposerDraft({
        mailbox: targetMb,
        from: overrides?.from || targetMb,
        to: overrides?.to || "",
        subject: overrides?.subject || "",
        body: overrides?.body || "",
        html: overrides?.html,
        replyId: overrides?.replyId,
      });
    },
    [activeMailbox, unlockedSet, unlocked, mailboxes]
  );

  const senderOptionsFor = useCallback(
    (mailbox: string) => {
      const out: { address: string; label: string }[] = [];
      const primary = workspace?.addresses.find((a) => a.address === mailbox);
      out.push({
        address: mailbox,
        label: primary?.displayName
          ? `${primary.displayName} <${mailbox}>`
          : mailbox,
      });
      for (const a of workspace?.addresses || []) {
        if (a.target === mailbox && a.ready) {
          out.push({
            address: a.address,
            label: a.displayName
              ? `${a.displayName} <${a.address}> (alias)`
              : `${a.address} (alias)`,
          });
        }
      }
      return out;
    },
    [workspace]
  );

  // Keyboard-first triage shortcuts
  useEffect(() => {
    if (!workspace) return;
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key >= "1" && e.key <= "9") {
        const idx = Number(e.key);
        e.preventDefault();
        if (idx === 1) {
          setActiveMailbox(UNIFIED_KEY);
        } else if (mailboxes[idx - 2]) {
          const mb = mailboxes[idx - 2].address;
          if (unlockedSet.has(mb)) setActiveMailbox(mb);
          else setUnlockTarget(mb);
        }
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName;
      const editable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (e.target as HTMLElement | null)?.isContentEditable;
      if (editable || composerDraft || paletteOpen || unlockTarget || drawerTab) {
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "c") {
        e.preventDefault();
        openCompose();
      } else if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        if (!displayedMessages.length) return;
        const curIdx = selectedMsg
          ? displayedMessages.findIndex(
              (m) => m.id === selectedMsg.id && m.mailbox === selectedMsg.mailbox
            )
          : -1;
        const next = displayedMessages[Math.min(displayedMessages.length - 1, curIdx + 1)];
        if (next) void openMessage(next);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!displayedMessages.length) return;
        const curIdx = selectedMsg
          ? displayedMessages.findIndex(
              (m) => m.id === selectedMsg.id && m.mailbox === selectedMsg.mailbox
            )
          : 0;
        const prev = displayedMessages[Math.max(0, curIdx - 1)];
        if (prev) void openMessage(prev);
      } else if (selectedMsg) {
        if (e.key === "r") {
          e.preventDefault();
          const replyAddr =
            selectedMsg.replyTo?.[0]?.email || senderEmail(selectedMsg.from);
          const subj = selectedMsg.subject.startsWith("Re:")
            ? selectedMsg.subject
            : `Re: ${selectedMsg.subject}`;
          openCompose({
            mailbox: selectedMsg.mailbox,
            to: replyAddr,
            subject: subj,
            replyId: selectedMsg.id,
          });
        } else if (e.key === "f") {
          e.preventDefault();
          const subj = selectedMsg.subject.startsWith("Fwd:")
            ? selectedMsg.subject
            : `Fwd: ${selectedMsg.subject}`;
          openCompose({
            mailbox: selectedMsg.mailbox,
            subject: subj,
            body: `\n\n--- Forwarded message ---\nFrom: ${senderLabel(selectedMsg.from)} <${senderEmail(selectedMsg.from)}>\nDate: ${formatFullTime(selectedMsg.receivedAt)}\n\n${selectedMsg.text || selectedMsg.preview}`,
          });
        } else if (e.key === "e") {
          e.preventDefault();
          void mutateMessage(selectedMsg, "move", { folder: "archive" });
        } else if (e.key === "s") {
          e.preventDefault();
          void mutateMessage(selectedMsg, "star", {
            value: !selectedMsg.keywords?.["$flagged"],
          });
        } else if (e.key === "u") {
          e.preventDefault();
          void mutateMessage(selectedMsg, "seen", {
            value: !selectedMsg.keywords?.["$seen"],
          });
        } else if (e.key === "#" || e.key === "Delete") {
          e.preventDefault();
          void mutateMessage(selectedMsg, "move", { folder: "trash" });
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    workspace,
    mailboxes,
    unlockedSet,
    composerDraft,
    paletteOpen,
    unlockTarget,
    drawerTab,
    displayedMessages,
    selectedMsg,
    openCompose,
    openMessage,
    mutateMessage,
  ]);

  async function handleDownloadAttachment(msg: MailMessage, att: MailAttachment) {
    const fileName = att.name || "attachment";
    try {
      if (att.type?.startsWith("image/")) {
        const b64 = await api.downloadBase64(msg.mailbox, att.blobId, fileName);
        setLightboxImg({
          name: fileName,
          src: `data:${att.type};base64,${b64}`,
        });
        return;
      }
      const dest = await save({ defaultPath: fileName });
      if (!dest) return;
      await api.saveAttachmentToPath(msg.mailbox, att.blobId, fileName, dest);
      pushToast("success", "Attachment saved", fileName);
    } catch (err) {
      pushToast("error", "Download failed", parseApiError(err).message);
    }
  }

  async function handleSaveAttachmentDirect(msg: MailMessage, att: MailAttachment) {
    const fileName = att.name || "attachment";
    try {
      const dest = await save({ defaultPath: fileName });
      if (!dest) return;
      await api.saveAttachmentToPath(msg.mailbox, att.blobId, fileName, dest);
      pushToast("success", "Saved to disk", fileName);
    } catch (err) {
      pushToast("error", "Save failed", parseApiError(err).message);
    }
  }

  async function handleLogout() {
    await api.logout();
    setWorkspace(null);
    setUnlocked([]);
    setMessages([]);
    setSelectedMsg(null);
    setDrawerTab(null);
    pushToast("info", "Signed out", "Local cache & Keychain cleared.");
  }

  // Unread counts per folder for the active view
  const folderCounts = useMemo(() => {
    const map: Record<string, { unread: number; total: number }> = {};
    for (const f of folders) {
      const role = f.role || "";
      if (!role) continue;
      if (!map[role]) map[role] = { unread: 0, total: 0 };
      map[role].unread += f.unreadEmails || 0;
      map[role].total += f.totalEmails || 0;
    }
    return map;
  }, [folders]);

  // Storage usage for active mailbox or total workspace
  const storageStats = useMemo(() => {
    if (activeMailbox !== UNIFIED_KEY) {
      const mb = mailboxes.find((m) => m.address === activeMailbox);
      if (mb) {
        const usedBytes = mb.used || 0;
        const limitBytes = Math.max(1, mb.mb) * 1024 * 1024;
        return {
          label: `${formatBytes(usedBytes)} / ${mb.mb} MB`,
          pct: Math.min(100, Math.round((usedBytes / limitBytes) * 100)),
        };
      }
    }
    const usedBytes = mailboxes.reduce((s, m) => s + (m.used || 0), 0);
    const limitMB =
      workspace?.plan?.storageMB ||
      mailboxes.reduce((s, m) => s + (m.mb || 0), 0) ||
      500;
    return {
      label: `${formatBytes(usedBytes)} / ${limitMB} MB`,
      pct: Math.min(100, Math.round((usedBytes / (limitMB * 1024 * 1024)) * 100)),
    };
  }, [activeMailbox, mailboxes, workspace]);

  return (
    <div className="desktop-root">
      <Titlebar
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenWorkspace={() => setDrawerTab("mailboxes")}
        sseConnected={sseConnected}
        authenticated={Boolean(workspace)}
        closeToTray={true}
        workspaceName={workspace?.user?.name}
      />

      <AnimatePresence>
        {availableUpdate && (
          <UpdateBanner
            update={availableUpdate}
            progress={updateProgress}
            error={updateError}
            onDismiss={() => setAvailableUpdate(null)}
            onInstall={async () => {
              setUpdateError("");
              setUpdateProgress({
                stage: "downloading",
                pct: 3,
                downloaded: 0,
                total: availableUpdate.size,
                version: availableUpdate.version,
              });
              try {
                await api.installUpdate(
                  availableUpdate.downloadUrl,
                  availableUpdate.version
                );
              } catch (err) {
                setUpdateProgress(null);
                setUpdateError(parseApiError(err).message);
              }
            }}
          />
        )}
      </AnimatePresence>

      {booting ? (
        <div className="boot-screen">
          <motion.img
            src="/logo-mark.png"
            alt="MailPines"
            className="boot-logo"
            animate={{ scale: [0.94, 1.05, 0.94] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
          />
          <p>Opening your workspace…</p>
        </div>
      ) : !workspace ? (
        <LoginView
          initialServer={serverUrl}
          onSuccess={async (st, srv) => {
            setServerUrl(srv);
            setWorkspace(st);
            const mbs = (st.addresses || [])
              .filter((a) => !a.target && a.ready)
              .map((a) => a.address);
            const already = await api.listUnlockedMailboxes(mbs);
            setUnlocked(already);
            if (already.length === 1) setActiveMailbox(already[0]);
            else if (already.length === 0 && mbs.length > 0) {
              setUnlockTarget(mbs[0]);
            }
          }}
        />
      ) : (
        <div className="workspace-grid">
          {/* ZONE 1: 64px Magnetic Mailbox Rail */}
          <div className="mailbox-rail" role="navigation" aria-label="Mailboxes">
            <button
              type="button"
              className={`rail-tile ${activeMailbox === UNIFIED_KEY ? "active" : ""}`}
              onClick={() => {
                setActiveMailbox(UNIFIED_KEY);
                setSelectedMsg(null);
              }}
              title="Unified Inbox (Ctrl+1)"
            >
              {activeMailbox === UNIFIED_KEY && (
                <motion.span
                  layoutId="rail-active-pill"
                  className="rail-indicator"
                  transition={{ type: "spring", stiffness: 460, damping: 30 }}
                />
              )}
              <Layers size={19} />
            </button>

            <div className="rail-divider" />

            <div className="rail-scroll">
              {mailboxes.map((mb, i) => {
                const isUnlocked = unlockedSet.has(mb.address);
                const isActive = activeMailbox === mb.address;
                const color = accentFor(mb.address);
                return (
                  <button
                    key={mb.address}
                    type="button"
                    className={`rail-tile ${isActive ? "active" : ""} ${!isUnlocked ? "locked" : ""}`}
                    onClick={() => {
                      if (isUnlocked) {
                        setActiveMailbox(mb.address);
                        setSelectedMsg(null);
                      } else {
                        setUnlockTarget(mb.address);
                      }
                    }}
                    title={`${mb.address}${isUnlocked ? ` (Ctrl+${i + 2})` : " — Click to unlock"}`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="rail-active-pill"
                        className="rail-indicator"
                        transition={{ type: "spring", stiffness: 460, damping: 30 }}
                      />
                    )}
                    <span
                      className="rail-avatar"
                      style={{
                        borderColor: isActive ? "var(--sun)" : `${color}55`,
                        color: isActive ? "var(--black)" : color,
                        background: isActive ? "var(--sun)" : `${color}18`,
                      }}
                    >
                      {initialsFrom(mb.displayName || mb.address)}
                    </span>
                    {!isUnlocked && (
                      <span className="rail-lock-dot">
                        <Lock size={9} />
                      </span>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                className="rail-tile rail-add"
                onClick={() => setDrawerTab("mailboxes")}
                title="Add or manage mailboxes"
              >
                <Plus size={18} />
              </button>
            </div>

            <div className="rail-bottom">
              {(workspace.deletedMailboxes?.length || 0) > 0 && (
                <button
                  type="button"
                  className="rail-tile rail-recovery-btn"
                  onClick={() => setDrawerTab("recovery")}
                  title={`7-Day Mailbox Recovery (${workspace.deletedMailboxes.length})`}
                >
                  <RotateCcw size={17} />
                  <span className="rail-mini-badge">
                    {workspace.deletedMailboxes.length}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="rail-tile"
                onClick={() => setDrawerTab("domains")}
                title="Workspace & DNS"
              >
                <Globe size={17} />
              </button>
              <button
                type="button"
                className="rail-tile"
                onClick={() => void handleLogout()}
                title="Sign out"
              >
                <LogOut size={17} />
              </button>
            </div>
          </div>

          {/* ZONE 2: Folder Sidebar */}
          <div className="folder-sidebar" role="navigation" aria-label="Folders">
            <div className="sidebar-mailbox-head">
              <strong className="sidebar-mb-title">
                {activeMailbox === UNIFIED_KEY
                  ? "Unified Inbox"
                  : activeMailbox.split("@")[0]}
              </strong>
              <span className="sidebar-mb-sub">
                {activeMailbox === UNIFIED_KEY
                  ? `${unlocked.length} of ${mailboxes.length} unlocked`
                  : `@${activeMailbox.split("@")[1]}`}
              </span>
            </div>

            <motion.button
              type="button"
              className="btn-sun compose-cta"
              onClick={() => openCompose()}
              whileHover={{ scale: 1.02, y: -1 }}
              whileTap={{ scale: 0.97 }}
            >
              <PenSquare size={15} />
              <span>Compose</span>
              <kbd>C</kbd>
            </motion.button>

            <div className="folder-list">
              {FOLDERS.map((f) => {
                const active = activeFolder === f.role;
                const count =
                  f.role === "inbox"
                    ? folderCounts["inbox"]?.unread || 0
                    : f.role === "drafts"
                      ? folderCounts["drafts"]?.total || 0
                      : 0;
                return (
                  <button
                    key={f.role}
                    type="button"
                    className={`folder-item ${active ? "active" : ""}`}
                    onClick={() => {
                      setActiveFolder(f.role);
                      setSelectedMsg(null);
                    }}
                  >
                    {active && (
                      <motion.span
                        layoutId="folder-active-bg"
                        className="folder-active-bg"
                        transition={{ type: "spring", stiffness: 460, damping: 34 }}
                      />
                    )}
                    <span className="folder-icon">{f.icon}</span>
                    <span className="folder-label">{f.label}</span>
                    {count > 0 && <span className="folder-badge">{count}</span>}
                  </button>
                );
              })}
            </div>

            <div className="sidebar-storage">
              <div className="storage-row">
                <span>Storage</span>
                <strong>{storageStats.pct}%</strong>
              </div>
              <div className="storage-track">
                <motion.div
                  className="storage-fill"
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(2, storageStats.pct)}%` }}
                  transition={{ type: "spring", stiffness: 120, damping: 20 }}
                />
              </div>
              <small>{storageStats.label}</small>
            </div>
          </div>

          {/* ZONE 3: Message List */}
          <div className="message-column">
            <div className="list-top">
              <div className="list-search-box">
                <Search size={14} />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Instant search… (/)"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
                {searchText && (
                  <button
                    type="button"
                    className="icon-ghost"
                    onClick={() => setSearchText("")}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="list-filter-row">
                {(["all", "unread", "starred"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={filterMode === mode ? "active" : ""}
                    onClick={() => setFilterMode(mode)}
                  >
                    {mode === "all"
                      ? "All"
                      : mode === "unread"
                        ? "Unread"
                        : "Starred"}
                  </button>
                ))}
                <span className="list-count">
                  {displayedMessages.length}
                </span>
              </div>
            </div>

            <div className="message-scroll">
              {unlocked.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-art">
                    <KeyRound size={28} />
                  </div>
                  <h3>Unlock your inbox</h3>
                  <p>
                    Unlock a mailbox once—its password stays encrypted in your
                    OS Keychain for instant sync & push notifications.
                  </p>
                  {mailboxes.length > 0 ? (
                    <button
                      type="button"
                      className="btn-sun"
                      onClick={() => setUnlockTarget(mailboxes[0].address)}
                    >
                      Unlock {mailboxes[0].address}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-sun"
                      onClick={() => setDrawerTab("mailboxes")}
                    >
                      Create your first mailbox
                    </button>
                  )}
                </div>
              ) : displayedMessages.length === 0 ? (
                <motion.div
                  className="empty-state"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                >
                  <motion.div
                    className="empty-art pine-breathe"
                    animate={{ scale: [1, 1.06, 1] }}
                    transition={{ duration: 3.8, repeat: Infinity, ease: "easeInOut" }}
                  >
                    <Sparkles size={26} />
                  </motion.div>
                  <h3 className="brush-empty">All clear.</h3>
                  <p>
                    {searchText
                      ? "No cached emails matched that query."
                      : `Nothing waiting in ${activeFolder}.`}
                  </p>
                </motion.div>
              ) : (
                <AnimatePresence initial={false}>
                  {displayedMessages.map((msg) => {
                    const isSelected =
                      selectedMsg?.id === msg.id &&
                      selectedMsg?.mailbox === msg.mailbox;
                    const isUnread = !msg.keywords?.["$seen"];
                    const isStarred = Boolean(msg.keywords?.["$flagged"]);
                    const sender = senderLabel(msg.from);
                    const dotColor = accentFor(msg.mailbox);

                    return (
                      <motion.div
                        key={`${msg.mailbox}:${msg.id}`}
                        layout="position"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, x: -16 }}
                        transition={{ duration: 0.16 }}
                        className={`msg-row ${isSelected ? "selected" : ""} ${isUnread ? "unread" : ""}`}
                        onClick={() => void openMessage(msg)}
                      >
                        <div className="msg-row-head">
                          <div className="msg-sender-wrap">
                            {isUnread && <span className="unread-dot" />}
                            <strong className="msg-sender">{sender}</strong>
                          </div>
                          <span className="msg-time">
                            {formatShortTime(msg.receivedAt)}
                          </span>
                        </div>

                        <div className="msg-subject">
                          {msg.subject || "(No subject)"}
                        </div>

                        <div className="msg-preview-row">
                          <span className="msg-preview">{msg.preview}</span>
                          <div className="msg-meta-icons">
                            {msg.hasAttachment && <Paperclip size={12} />}
                            {activeMailbox === UNIFIED_KEY && (
                              <span
                                className="unified-dot"
                                style={{ background: dotColor }}
                                title={msg.mailbox}
                              />
                            )}
                          </div>
                        </div>

                        <div
                          className="msg-hover-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className={isStarred ? "starred-on" : ""}
                            onClick={() =>
                              void mutateMessage(msg, "star", {
                                value: !isStarred,
                              })
                            }
                            title="Star (s)"
                          >
                            <Star
                              size={13}
                              fill={isStarred ? "currentColor" : "none"}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void mutateMessage(msg, "seen", {
                                value: isUnread,
                              })
                            }
                            title={isUnread ? "Mark read (u)" : "Mark unread (u)"}
                          >
                            {isUnread ? (
                              <MailOpen size={13} />
                            ) : (
                              <Mail size={13} />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void mutateMessage(msg, "move", {
                                folder: "archive",
                              })
                            }
                            title="Archive (e)"
                          >
                            <Archive size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void mutateMessage(msg, "move", {
                                folder: "trash",
                              })
                            }
                            title="Trash (#)"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              )}
            </div>
          </div>

          {/* ZONE 4: Seamless Reading Pane */}
          <div className="reader-pane">
            <AnimatePresence mode="wait">
              {!selectedMsg ? (
                <motion.div
                  key="reader-empty"
                  className="reader-placeholder"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <img
                    src="/pine.svg"
                    alt=""
                    className="placeholder-pine"
                  />
                  <h2 className="brush-empty">Select a conversation</h2>
                  <p>
                    Use <kbd>J</kbd> / <kbd>K</kbd> to glide through mail,{" "}
                    <kbd>C</kbd> to compose, or <kbd>Ctrl K</kbd> for anything.
                  </p>
                </motion.div>
              ) : (
                <motion.div
                  key={`${selectedMsg.mailbox}:${selectedMsg.id}`}
                  className="reader-content"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div className="reader-toolbar">
                    <span className="reader-mailbox-chip">
                      {selectedMsg.mailbox}
                    </span>
                    <div className="reader-actions">
                      <button
                        type="button"
                        className="icon-ghost"
                        onClick={() =>
                          void mutateMessage(selectedMsg, "star", {
                            value: !selectedMsg.keywords?.["$flagged"],
                          })
                        }
                        title="Star (s)"
                      >
                        <Star
                          size={16}
                          color={
                            selectedMsg.keywords?.["$flagged"]
                              ? "#F6D400"
                              : undefined
                          }
                          fill={
                            selectedMsg.keywords?.["$flagged"]
                              ? "#F6D400"
                              : "none"
                          }
                        />
                      </button>
                      <button
                        type="button"
                        className="icon-ghost"
                        onClick={() =>
                          void mutateMessage(selectedMsg, "seen", {
                            value: !selectedMsg.keywords?.["$seen"],
                          })
                        }
                        title="Toggle unread (u)"
                      >
                        <MailOpen size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-ghost"
                        onClick={() =>
                          void mutateMessage(selectedMsg, "move", {
                            folder: "archive",
                          })
                        }
                        title="Archive (e)"
                      >
                        <Archive size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-ghost danger-hover"
                        onClick={() =>
                          void mutateMessage(selectedMsg, "move", {
                            folder: "trash",
                          })
                        }
                        title="Move to Trash (#)"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>

                  <div className="reader-scroll">
                    <h1 className="reader-subject">
                      {selectedMsg.subject || "(No subject)"}
                    </h1>

                    <div className="reader-sender-bar">
                      <div
                        className="reader-avatar"
                        style={{
                          background: `${accentFor(senderEmail(selectedMsg.from))}22`,
                          color: accentFor(senderEmail(selectedMsg.from)),
                        }}
                      >
                        {initialsFrom(senderLabel(selectedMsg.from))}
                      </div>
                      <div className="reader-sender-info">
                        <div className="reader-sender-line">
                          <strong>{senderLabel(selectedMsg.from)}</strong>
                          <span>&lt;{senderEmail(selectedMsg.from)}&gt;</span>
                        </div>
                        <div className="reader-recipient-line">
                          <span>
                            To{" "}
                            {selectedMsg.to
                              ?.map((t) => t.name || t.email)
                              .join(", ") || selectedMsg.mailbox}
                          </span>
                          <span>· {formatFullTime(selectedMsg.receivedAt)}</span>
                        </div>
                      </div>
                    </div>

                    {loadingMsg ? (
                      <div className="reader-skeleton">
                        <div className="skel-line w-85" />
                        <div className="skel-line w-65" />
                        <div className="skel-line w-92" />
                      </div>
                    ) : (
                      <EmailBody
                        html={selectedMsg.html}
                        text={selectedMsg.text || selectedMsg.preview || ""}
                        clipped={selectedMsg.htmlClipped}
                        theme="dark"
                        inlineImage={(cid) => {
                          const att = selectedMsg.attachments?.find(
                            (a) =>
                              a.cid &&
                              a.cid.replace(/^<|>$/g, "") === cid
                          );
                          if (!att) return undefined;
                          return api
                            .downloadBase64(
                              selectedMsg.mailbox,
                              att.blobId,
                              att.name || "inline"
                            )
                            .then(
                              (b64) =>
                                `data:${att.type || "image/png"};base64,${b64}`
                            );
                        }}
                      />
                    )}

                    {selectedMsg.attachments &&
                      selectedMsg.attachments.filter(
                        (a) => a.disposition !== "inline" || a.name
                      ).length > 0 && (
                        <div className="reader-attachments">
                          <h4>Attachments</h4>
                          <div className="att-grid">
                            {selectedMsg.attachments
                              .filter((a) => a.blobId)
                              .map((att) => (
                                <div key={att.blobId} className="att-card">
                                  <button
                                    type="button"
                                    className="att-main"
                                    onClick={() =>
                                      void handleDownloadAttachment(
                                        selectedMsg,
                                        att
                                      )
                                    }
                                  >
                                    <Paperclip size={15} />
                                    <div>
                                      <strong>{att.name || "Attachment"}</strong>
                                      <small>{formatBytes(att.size)}</small>
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-ghost"
                                    onClick={() =>
                                      void handleSaveAttachmentDirect(
                                        selectedMsg,
                                        att
                                      )
                                    }
                                    title="Save file as…"
                                  >
                                    <Download size={14} />
                                  </button>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}

                    <div className="reader-reply-strip">
                      <motion.button
                        type="button"
                        className="btn-sun"
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => {
                          const replyAddr =
                            selectedMsg.replyTo?.[0]?.email ||
                            senderEmail(selectedMsg.from);
                          const subj = selectedMsg.subject.startsWith("Re:")
                            ? selectedMsg.subject
                            : `Re: ${selectedMsg.subject}`;
                          openCompose({
                            mailbox: selectedMsg.mailbox,
                            to: replyAddr,
                            subject: subj,
                            replyId: selectedMsg.id,
                          });
                        }}
                      >
                        <Reply size={15} />
                        <span>Reply</span>
                      </motion.button>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          const subj = selectedMsg.subject.startsWith("Fwd:")
                            ? selectedMsg.subject
                            : `Fwd: ${selectedMsg.subject}`;
                          openCompose({
                            mailbox: selectedMsg.mailbox,
                            subject: subj,
                            body: `\n\n--- Forwarded message ---\nFrom: ${senderLabel(selectedMsg.from)} <${senderEmail(selectedMsg.from)}>\nDate: ${formatFullTime(selectedMsg.receivedAt)}\n\n${selectedMsg.text || selectedMsg.preview}`,
                          });
                        }}
                      >
                        <Forward size={15} />
                        <span>Forward</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}

      {/* Overlays & Modals */}
      <AnimatePresence>
        {unlockTarget && (
          <UnlockModal
            mailbox={unlockTarget}
            onClose={() => setUnlockTarget(null)}
            onUnlocked={(mb) => {
              setUnlockTarget(null);
              setUnlocked((prev) => (prev.includes(mb) ? prev : [...prev, mb]));
              setActiveMailbox(mb);
              pushToast("success", "Mailbox unlocked", `${mb} synced to Keychain.`);
            }}
          />
        )}

        {composerDraft && (
          <ComposerModal
            draft={composerDraft}
            senderOptions={senderOptionsFor(composerDraft.mailbox)}
            onClose={() => setComposerDraft(null)}
            onSent={({ action, to }) => {
              setComposerDraft(null);
              pushToast(
                "success",
                action === "send" ? "Message sent" : "Draft saved",
                action === "send" ? `Delivered to ${to}` : undefined
              );
              void syncMailboxFolder(activeMailbox, activeFolder, true);
            }}
          />
        )}

        {paletteOpen && workspace && (
          <CommandPalette
            mailboxes={mailboxes}
            unlockedSet={unlockedSet}
            deletedCount={workspace.deletedMailboxes?.length || 0}
            onClose={() => setPaletteOpen(false)}
            onCompose={() => openCompose()}
            onSelectMailbox={(mb) => {
              if (mb === UNIFIED_KEY || unlockedSet.has(mb)) {
                setActiveMailbox(mb);
              } else {
                setUnlockTarget(mb);
              }
            }}
            onSelectFolder={(f) => setActiveFolder(f)}
            onOpenMessage={(m) => {
              if (unlockedSet.has(m.mailbox)) {
                setActiveMailbox(m.mailbox);
                void openMessage(m);
              } else {
                setUnlockTarget(m.mailbox);
              }
            }}
            onOpenWorkspace={(tab) => setDrawerTab(tab)}
            onLogout={() => void handleLogout()}
          />
        )}

        {drawerTab && workspace && (
          <WorkspaceDrawer
            tab={drawerTab}
            state={workspace}
            unlockedSet={unlockedSet}
            onChangeTab={setDrawerTab}
            onClose={() => setDrawerTab(null)}
            onRefreshState={async () => {
              await refreshWorkspace();
            }}
            onRequestUnlock={(mb) => {
              setDrawerTab(null);
              setUnlockTarget(mb);
            }}
            onLockMailbox={async (mb) => {
              await api.lockMailbox(mb);
              setUnlocked((prev) => prev.filter((x) => x !== mb));
              if (activeMailbox === mb) setActiveMailbox(UNIFIED_KEY);
              pushToast("info", "Mailbox locked", `${mb} removed from Keychain.`);
            }}
            onToast={pushToast}
          />
        )}

        {lightboxImg && (
          <motion.div
            className="modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightboxImg(null)}
          >
            <motion.div
              className="lightbox-box"
              onClick={(e) => e.stopPropagation()}
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
            >
              <div className="lightbox-bar">
                <strong>{lightboxImg.name}</strong>
                <button
                  type="button"
                  className="icon-ghost"
                  onClick={() => setLightboxImg(null)}
                >
                  <X size={18} />
                </button>
              </div>
              <img src={lightboxImg.src} alt={lightboxImg.name} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Animated Toast Stack */}
      <div className="toast-stack" aria-live="polite">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              className={`toast-card toast-${t.kind}`}
              initial={{ opacity: 0, y: 18, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.94 }}
              transition={{ type: "spring", stiffness: 420, damping: 30 }}
            >
              <CheckCircle2 size={16} />
              <div>
                <strong>{t.title}</strong>
                {t.detail && <p>{t.detail}</p>}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

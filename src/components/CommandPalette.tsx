import { motion } from "framer-motion";
import {
  Archive,
  Clock,
  Globe,
  Inbox,
  Layers,
  LogOut,
  Mail,
  Moon,
  PenSquare,
  RotateCcw,
  Search,
  Send,
  Star,
  Sun,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, formatShortTime, senderLabel, UNIFIED_KEY } from "../api";
import type { FolderRole, MailMessage, WorkspaceAddress } from "../types";

interface PaletteItem {
  id: string;
  group: "Actions" | "Mailboxes" | "Folders" | "Instant Local Search";
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  mailboxes: WorkspaceAddress[];
  unlockedSet: Set<string>;
  theme: "dark" | "light";
  deletedCount: number;
  onClose: () => void;
  onCompose: () => void;
  onSelectMailbox: (mailbox: string) => void;
  onSelectFolder: (folder: FolderRole) => void;
  onOpenMessage: (msg: MailMessage) => void;
  onToggleTheme: () => void;
  onOpenWorkspace: (tab: "mailboxes" | "domains" | "recovery" | "sessions") => void;
  onLogout: () => void;
}

export function CommandPalette({
  mailboxes,
  unlockedSet,
  theme,
  deletedCount,
  onClose,
  onCompose,
  onSelectMailbox,
  onSelectFolder,
  onOpenMessage,
  onToggleTheme,
  onOpenWorkspace,
  onLogout,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [mailHits, setMailHits] = useState<MailMessage[]>([]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setMailHits([]);
      return;
    }
    let alive = true;
    api
      .searchCachedMail(null, trimmed)
      .then((rows) => {
        if (alive) setMailHits(rows.slice(0, 6));
      })
      .catch(() => {
        if (alive) setMailHits([]);
      });
    return () => {
      alive = false;
    };
  }, [query]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [
      {
        id: "act-compose",
        group: "Actions",
        label: "Compose new email",
        hint: "C",
        icon: <PenSquare size={15} />,
        run: () => {
          onClose();
          onCompose();
        },
      },
      {
        id: "act-theme",
        group: "Actions",
        label:
          theme === "dark"
            ? "Switch to Warm Paper (Light)"
            : "Switch to Jet Ink (Dark)",
        icon: theme === "dark" ? <Sun size={15} /> : <Moon size={15} />,
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: "act-domains",
        group: "Actions",
        label: "Manage Domains & DNS status",
        icon: <Globe size={15} />,
        run: () => {
          onClose();
          onOpenWorkspace("domains");
        },
      },
      {
        id: "act-recovery",
        group: "Actions",
        label:
          deletedCount > 0
            ? `Open 7-Day Mailbox Recovery (${deletedCount} available)`
            : "Open 7-Day Mailbox Recovery",
        icon: <RotateCcw size={15} />,
        run: () => {
          onClose();
          onOpenWorkspace("recovery");
        },
      },
      {
        id: "act-sessions",
        group: "Actions",
        label: "Inspect Active Devices & Sessions",
        icon: <Clock size={15} />,
        run: () => {
          onClose();
          onOpenWorkspace("sessions");
        },
      },
      {
        id: "act-logout",
        group: "Actions",
        label: "Sign out of workspace",
        icon: <LogOut size={15} />,
        run: () => {
          onClose();
          onLogout();
        },
      },
      {
        id: "mb-unified",
        group: "Mailboxes",
        label: "Unified Inbox (All unlocked mailboxes)",
        hint: "Ctrl 1",
        icon: <Layers size={15} />,
        run: () => {
          onSelectMailbox(UNIFIED_KEY);
          onClose();
        },
      },
      ...mailboxes.map((mb, i) => ({
        id: `mb-${mb.address}`,
        group: "Mailboxes" as const,
        label: mb.address,
        hint: unlockedSet.has(mb.address) ? `Ctrl ${i + 2}` : "Locked",
        icon: <Mail size={15} />,
        run: () => {
          onSelectMailbox(mb.address);
          onClose();
        },
      })),
      {
        id: "f-inbox",
        group: "Folders",
        label: "Go to Inbox",
        icon: <Inbox size={15} />,
        run: () => {
          onSelectFolder("inbox");
          onClose();
        },
      },
      {
        id: "f-starred",
        group: "Folders",
        label: "Go to Starred",
        icon: <Star size={15} />,
        run: () => {
          onSelectFolder("starred");
          onClose();
        },
      },
      {
        id: "f-sent",
        group: "Folders",
        label: "Go to Sent",
        icon: <Send size={15} />,
        run: () => {
          onSelectFolder("sent");
          onClose();
        },
      },
      {
        id: "f-archive",
        group: "Folders",
        label: "Go to Archive",
        icon: <Archive size={15} />,
        run: () => {
          onSelectFolder("archive");
          onClose();
        },
      },
      {
        id: "f-trash",
        group: "Folders",
        label: "Go to Trash",
        icon: <Trash2 size={15} />,
        run: () => {
          onSelectFolder("trash");
          onClose();
        },
      },
    ];

    const filtered = q
      ? list.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.group.toLowerCase().includes(q)
        )
      : list;

    const mailItems: PaletteItem[] = mailHits.map((m) => ({
      id: `msg-${m.mailbox}-${m.id}`,
      group: "Instant Local Search",
      label: m.subject || "(No subject)",
      hint: `${senderLabel(m.from)} · ${formatShortTime(m.receivedAt)}`,
      icon: <Search size={14} />,
      run: () => {
        onOpenMessage(m);
        onClose();
      },
    }));

    return [...mailItems, ...filtered];
  }, [
    query,
    mailHits,
    mailboxes,
    unlockedSet,
    theme,
    deletedCount,
    onClose,
    onCompose,
    onOpenMessage,
    onOpenWorkspace,
    onSelectFolder,
    onSelectMailbox,
    onToggleTheme,
    onLogout,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, items.length]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) =>
          items.length ? (i - 1 + items.length) % items.length : 0
        );
      } else if (e.key === "Enter" && items[activeIndex]) {
        e.preventDefault();
        items[activeIndex].run();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, activeIndex, onClose]);

  let lastGroup = "";

  return (
    <motion.div
      className="palette-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        className="palette-box"
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.95, y: -16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: -10 }}
        transition={{ type: "spring", stiffness: 420, damping: 32 }}
      >
        <div className="palette-input-row">
          <Search size={17} />
          <input
            type="text"
            autoFocus
            placeholder="Search emails offline (<5ms) or jump to any command…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>ESC</kbd>
        </div>

        <div className="palette-list">
          {items.length === 0 ? (
            <div className="palette-empty">
              No matching commands or cached emails.
            </div>
          ) : (
            items.map((item, idx) => {
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="palette-group">{item.group}</div>
                  )}
                  <button
                    type="button"
                    className={`palette-item ${idx === activeIndex ? "active" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.run}
                  >
                    <span className="palette-item-icon">{item.icon}</span>
                    <span className="palette-item-label">{item.label}</span>
                    {item.hint && (
                      <span className="palette-item-hint">{item.hint}</span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

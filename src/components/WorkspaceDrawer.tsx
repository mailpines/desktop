import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RotateCcw,
  Shield,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api, daysRemaining, formatBytes, parseApiError } from "../api";
import type { ActiveSession, WorkspaceState } from "../types";

export type DrawerTab = "mailboxes" | "domains" | "recovery" | "sessions";

interface WorkspaceDrawerProps {
  tab: DrawerTab;
  state: WorkspaceState;
  unlockedSet: Set<string>;
  onChangeTab: (tab: DrawerTab) => void;
  onClose: () => void;
  onRefreshState: () => Promise<void>;
  onRequestUnlock: (mailbox: string) => void;
  onLockMailbox: (mailbox: string) => void;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

export function WorkspaceDrawer({
  tab,
  state,
  unlockedSet,
  onChangeTab,
  onClose,
  onRefreshState,
  onRequestUnlock,
  onLockMailbox,
  onToast,
}: WorkspaceDrawerProps) {
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  // Create mailbox form
  const [showCreate, setShowCreate] = useState(false);
  const [localPart, setLocalPart] = useState("");
  const [selectedDomain, setSelectedDomain] = useState(
    state.domains.find((d) => d.active)?.name || state.shared || "mailpines.test"
  );
  const [newPassword, setNewPassword] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newQuotaMB, setNewQuotaMB] = useState(250);
  const [busy, setBusy] = useState(false);

  // Restore mailbox prompt
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [restorePassword, setRestorePassword] = useState("");

  // DNS detail copy state
  const [copiedKey, setCopiedKey] = useState("");

  useEffect(() => {
    if (tab === "sessions") {
      setLoadingSessions(true);
      api
        .workspaceApi<{ sessions: ActiveSession[] }>("GET", "/api/sessions")
        .then((res) => setSessions(res.sessions || []))
        .catch((err) => onToast("error", "Sessions failed", parseApiError(err).message))
        .finally(() => setLoadingSessions(false));
    }
  }, [tab, onToast]);

  const mailboxes = state.addresses.filter((a) => !a.target);
  const aliases = state.addresses.filter((a) => Boolean(a.target));

  function copyText(key: string, value: string) {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 1600);
  }

  async function createMailbox(e: FormEvent) {
    e.preventDefault();
    const addr = `${localPart.trim().toLowerCase()}@${selectedDomain}`;
    setBusy(true);
    try {
      await api.workspaceApi("POST", "/api/addresses", {
        kind: "mailbox",
        address: addr,
        password: newPassword,
        name: newDisplayName.trim(),
        mb: Number(newQuotaMB) || 250,
      });
      await onRefreshState();
      onToast("success", "Mailbox created", addr);
      setLocalPart("");
      setNewPassword("");
      setNewDisplayName("");
      setShowCreate(false);
    } catch (err) {
      onToast("error", "Could not create mailbox", parseApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteMailbox(address: string) {
    setBusy(true);
    try {
      await api.workspaceApi("POST", "/api/addresses/delete", { address });
      onLockMailbox(address);
      await onRefreshState();
      onToast(
        "info",
        "Moved to 7-day recovery",
        `${address} can be restored for the next 7 days.`
      );
    } catch (err) {
      onToast("error", "Delete failed", parseApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function restoreMailbox(e: FormEvent) {
    e.preventDefault();
    if (!restoreId) return;
    setBusy(true);
    try {
      await api.workspaceApi("POST", "/api/mailboxes/restore", {
        id: restoreId,
        password: restorePassword,
      });
      setRestoreId(null);
      setRestorePassword("");
      await onRefreshState();
      onToast("success", "Mailbox restored", "All mail & folders are back.");
    } catch (err) {
      onToast("error", "Restore failed", parseApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function purgeMailbox(id: string, address: string) {
    setBusy(true);
    try {
      await api.workspaceApi("POST", "/api/mailboxes/purge", { id });
      await onRefreshState();
      onToast("info", "Permanently purged", address);
    } catch (err) {
      onToast("error", "Purge failed", parseApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function revokeSession(id: string) {
    try {
      await api.workspaceApi("POST", "/api/sessions/revoke", { id });
      const res = await api.workspaceApi<{ sessions: ActiveSession[] }>(
        "GET",
        "/api/sessions"
      );
      setSessions(res.sessions || []);
      onToast("success", "Session revoked");
    } catch (err) {
      onToast("error", "Revoke failed", parseApiError(err).message);
    }
  }

  const tabs: { id: DrawerTab; label: string; badge?: number }[] = [
    { id: "mailboxes", label: "Mailboxes", badge: mailboxes.length },
    { id: "domains", label: "Domains & DNS", badge: state.domains.length },
    {
      id: "recovery",
      label: "7-Day Recovery",
      badge: state.deletedMailboxes?.length || 0,
    },
    { id: "sessions", label: "Sessions" },
  ];

  return (
    <motion.div
      className="drawer-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        className="drawer-panel"
        onClick={(e) => e.stopPropagation()}
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "spring", stiffness: 360, damping: 34 }}
      >
        <div className="drawer-head">
          <div>
            <h2>Workspace Control</h2>
            <p>
              {state.user?.name} · {state.user?.email}
              {state.plan ? ` · ${state.plan.name} plan` : ""}
            </p>
          </div>
          <button type="button" className="icon-ghost" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="drawer-tabs">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={tab === t.id ? "active" : ""}
              onClick={() => onChangeTab(t.id)}
            >
              <span>{t.label}</span>
              {typeof t.badge === "number" && t.badge > 0 && (
                <em className="tab-count">{t.badge}</em>
              )}
              {tab === t.id && (
                <motion.span
                  layoutId="drawer-tab-underline"
                  className="drawer-tab-bar"
                  transition={{ type: "spring", stiffness: 450, damping: 32 }}
                />
              )}
            </button>
          ))}
        </div>

        <div className="drawer-body">
          <AnimatePresence mode="wait">
            {tab === "mailboxes" && (
              <motion.div
                key="tab-mailboxes"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="drawer-section"
              >
                <div className="drawer-section-head">
                  <h3>Your mailboxes ({mailboxes.length})</h3>
                  <button
                    type="button"
                    className="btn-sun btn-sm"
                    onClick={() => setShowCreate((v) => !v)}
                  >
                    <Plus size={14} />
                    <span>New mailbox</span>
                  </button>
                </div>

                <AnimatePresence>
                  {showCreate && (
                    <motion.form
                      className="drawer-create-card"
                      onSubmit={createMailbox}
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                    >
                      <div className="create-grid">
                        <label className="field">
                          <span>Address</span>
                          <div className="addr-split">
                            <input
                              type="text"
                              required
                              placeholder="founder"
                              value={localPart}
                              onChange={(e) => setLocalPart(e.target.value)}
                            />
                            <select
                              value={selectedDomain}
                              onChange={(e) => setSelectedDomain(e.target.value)}
                            >
                              {state.domains
                                .filter((d) => d.active)
                                .map((d) => (
                                  <option key={d.name} value={d.name}>
                                    @{d.name}
                                  </option>
                                ))}
                              {state.shared && (
                                <option value={state.shared}>
                                  @{state.shared}
                                </option>
                              )}
                            </select>
                          </div>
                        </label>
                        <label className="field">
                          <span>Display name (optional)</span>
                          <input
                            type="text"
                            placeholder="Alex Rivera"
                            value={newDisplayName}
                            onChange={(e) => setNewDisplayName(e.target.value)}
                          />
                        </label>
                        <label className="field">
                          <span>Mailbox password (12+ chars)</span>
                          <input
                            type="password"
                            required
                            minLength={12}
                            placeholder="Strong unique password"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                          />
                        </label>
                        <label className="field">
                          <span>Quota (MB)</span>
                          <input
                            type="number"
                            min={50}
                            max={10240}
                            value={newQuotaMB}
                            onChange={(e) =>
                              setNewQuotaMB(Number(e.target.value))
                            }
                          />
                        </label>
                      </div>
                      <div className="modal-actions">
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => setShowCreate(false)}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="btn-sun btn-sm"
                          disabled={busy}
                        >
                          {busy ? "Creating…" : "Create mailbox"}
                        </button>
                      </div>
                    </motion.form>
                  )}
                </AnimatePresence>

                <div className="drawer-cards">
                  {mailboxes.map((mb) => {
                    const unlocked = unlockedSet.has(mb.address);
                    const mbAliases = aliases.filter(
                      (a) => a.target === mb.address
                    );
                    return (
                      <div key={mb.address} className="drawer-card">
                        <div className="drawer-card-main">
                          <div className="drawer-card-title">
                            <Mail size={15} />
                            <strong>{mb.address}</strong>
                            {mb.displayName && (
                              <span className="muted-tag">{mb.displayName}</span>
                            )}
                          </div>
                          <div className="drawer-card-meta">
                            <span>
                              {formatBytes(mb.used)} / {mb.mb} MB
                            </span>
                            {mbAliases.length > 0 && (
                              <span>
                                · {mbAliases.length} alias
                                {mbAliases.length > 1 ? "es" : ""}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="drawer-card-actions">
                          {unlocked ? (
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => onLockMailbox(mb.address)}
                              title="Remove from OS Keychain"
                            >
                              <Lock size={13} />
                              <span>Lock</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-sun btn-sm"
                              onClick={() => onRequestUnlock(mb.address)}
                            >
                              <Unlock size={13} />
                              <span>Unlock</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-ghost danger-hover"
                            disabled={busy}
                            onClick={() => void deleteMailbox(mb.address)}
                            title="Move to 7-day recovery vault"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            )}

            {tab === "domains" && (
              <motion.div
                key="tab-domains"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="drawer-section"
              >
                <div className="drawer-section-head">
                  <h3>Custom domains ({state.domains.length})</h3>
                </div>
                {state.domains.length === 0 ? (
                  <div className="drawer-empty">
                    <Globe size={28} />
                    <p>No custom domains attached yet.</p>
                  </div>
                ) : (
                  <div className="drawer-cards">
                    {state.domains.map((dom) => (
                      <div key={dom.name} className="drawer-card domain-card">
                        <div className="drawer-card-main">
                          <div className="drawer-card-title">
                            <Globe size={15} />
                            <strong>{dom.name}</strong>
                            <span
                              className={`status-dot-label ${dom.active ? "ok" : "warn"}`}
                            >
                              <CheckCircle2 size={12} />
                              {dom.active ? "Active" : "Verification pending"}
                            </span>
                          </div>
                          <div className="dns-mini-rows">
                            <div className="dns-mini-row">
                              <code>MX</code>
                              <span>{state.mailHost || "mx.mailpines.trqsh.uz"}</span>
                              <button
                                type="button"
                                className="icon-ghost"
                                onClick={() =>
                                  copyText(
                                    `${dom.name}-mx`,
                                    state.mailHost || "mx.mailpines.trqsh.uz"
                                  )
                                }
                              >
                                {copiedKey === `${dom.name}-mx` ? (
                                  <Check size={13} />
                                ) : (
                                  <Copy size={13} />
                                )}
                              </button>
                            </div>
                            {state.spf && (
                              <div className="dns-mini-row">
                                <code>SPF</code>
                                <span>{state.spf}</span>
                                <button
                                  type="button"
                                  className="icon-ghost"
                                  onClick={() =>
                                    copyText(`${dom.name}-spf`, state.spf || "")
                                  }
                                >
                                  {copiedKey === `${dom.name}-spf` ? (
                                    <Check size={13} />
                                  ) : (
                                    <Copy size={13} />
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}

            {tab === "recovery" && (
              <motion.div
                key="tab-recovery"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="drawer-section"
              >
                <div className="drawer-section-head">
                  <h3>7-Day Isolated Recovery Vault</h3>
                </div>
                <p className="drawer-hint">
                  Deleted mailboxes are quarantined in an isolated vault for 7
                  days so you can recover every email—while releasing the
                  address cleanly if you don’t.
                </p>

                {!state.deletedMailboxes?.length ? (
                  <div className="drawer-empty">
                    <RotateCcw size={26} />
                    <p>No deleted mailboxes in recovery.</p>
                  </div>
                ) : (
                  <div className="drawer-cards">
                    {state.deletedMailboxes.map((d) => (
                      <div key={d.id} className="drawer-card recovery-card">
                        <div className="drawer-card-main">
                          <div className="drawer-card-title">
                            <RotateCcw size={15} />
                            <strong>{d.address}</strong>
                            <span className="countdown-chip">
                              {daysRemaining(d.expiresAt)}
                            </span>
                          </div>
                          <div className="drawer-card-meta">
                            <span>Quota {d.mb} MB</span>
                            {d.displayName && <span>· {d.displayName}</span>}
                          </div>
                        </div>

                        {restoreId === d.id ? (
                          <form
                            className="restore-inline-form"
                            onSubmit={restoreMailbox}
                          >
                            <input
                              type="password"
                              required
                              minLength={12}
                              placeholder="New mailbox password (12+ chars)"
                              value={restorePassword}
                              onChange={(e) =>
                                setRestorePassword(e.target.value)
                              }
                            />
                            <button
                              type="submit"
                              className="btn-sun btn-sm"
                              disabled={busy}
                            >
                              Restore
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => setRestoreId(null)}
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <div className="drawer-card-actions">
                            <button
                              type="button"
                              className="btn-sun btn-sm"
                              onClick={() => {
                                setRestoreId(d.id);
                                setRestorePassword("");
                              }}
                            >
                              <KeyRound size={13} />
                              <span>Restore</span>
                            </button>
                            <button
                              type="button"
                              className="icon-ghost danger-hover"
                              disabled={busy}
                              onClick={() => void purgeMailbox(d.id, d.address)}
                              title="Permanently delete now"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}

            {tab === "sessions" && (
              <motion.div
                key="tab-sessions"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="drawer-section"
              >
                <div className="drawer-section-head">
                  <h3>Active Devices & Sessions</h3>
                  {sessions.length > 1 && (
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => void revokeSession("others")}
                    >
                      Revoke all other devices
                    </button>
                  )}
                </div>

                {loadingSessions ? (
                  <div className="drawer-empty">Loading sessions…</div>
                ) : (
                  <div className="drawer-cards">
                    {sessions.map((s) => (
                      <div key={s.id} className="drawer-card">
                        <div className="drawer-card-main">
                          <div className="drawer-card-title">
                            <Shield size={15} />
                            <strong>{s.userAgent || "MailPines Session"}</strong>
                            {s.current && (
                              <span className="status-dot-label ok">
                                This device
                              </span>
                            )}
                          </div>
                          <div className="drawer-card-meta">
                            <span>
                              Expires{" "}
                              {new Date(s.expires).toLocaleDateString()}
                            </span>
                          </div>
                        </div>
                        {!s.current && (
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            onClick={() => void revokeSession(s.id)}
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  );
}

import { motion } from "framer-motion";
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, X } from "lucide-react";
import { FormEvent, useState } from "react";
import { api, parseApiError } from "../api";

interface UnlockModalProps {
  mailbox: string;
  onClose: () => void;
  onUnlocked: (mailbox: string) => void;
}

export function UnlockModal({ mailbox, onClose, onUnlocked }: UnlockModalProps) {
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.unlockMailbox(mailbox, password);
      onUnlocked(mailbox);
    } catch (err) {
      setError(parseApiError(err).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <motion.div
      className="modal-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.form
        className="modal-card unlock-card"
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.94, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 12 }}
        transition={{ type: "spring", stiffness: 360, damping: 28 }}
      >
        <div className="modal-head">
          <div className="unlock-badge">
            <KeyRound size={18} />
          </div>
          <div>
            <h3>Unlock mailbox</h3>
            <p className="mono-addr">{mailbox}</p>
          </div>
          <button
            type="button"
            className="icon-ghost"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={17} />
          </button>
        </div>

        {error && <div className="form-error">{error}</div>}

        <label className="field">
          <span>Mailbox password</span>
          <div className="pw-wrap">
            <input
              type={showPw ? "text" : "password"}
              required
              autoFocus
              placeholder="Enter this mailbox's password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="pw-eye"
              onClick={() => setShowPw((v) => !v)}
              aria-label={showPw ? "Hide" : "Show"}
            >
              {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </label>

        <div className="keychain-hint">
          <ShieldCheck size={15} />
          <span>
            Saved securely in your OS Keychain so MailPines can sync & notify in
            the background.
          </span>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <motion.button
            type="submit"
            className="btn-sun"
            disabled={loading}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            <Lock size={14} />
            <span>{loading ? "Unlocking…" : "Unlock & sync"}</span>
          </motion.button>
        </div>
      </motion.form>
    </motion.div>
  );
}

import { motion } from "framer-motion";
import { ArrowDownToLine, Sparkles, X } from "lucide-react";
import { formatBytes } from "../api";
import type { UpdateInfo, UpdateProgress } from "../types";

interface UpdateBannerProps {
  update: UpdateInfo;
  progress: UpdateProgress | null;
  error: string;
  onInstall: () => void;
  onDismiss: () => void;
}

export function UpdateBanner({
  update,
  progress,
  error,
  onInstall,
  onDismiss,
}: UpdateBannerProps) {
  const busy = progress !== null;

  return (
    <motion.div
      className="update-banner"
      initial={{ opacity: 0, y: -18, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -14, scale: 0.94 }}
      transition={{ type: "spring", stiffness: 420, damping: 28 }}
      role="status"
      aria-live="polite"
    >
      <div className="update-banner-glow" aria-hidden="true" />
      <div className="update-banner-top">
        <div className="update-banner-icon">
          <Sparkles size={15} />
        </div>
        <div className="update-banner-copy">
          <strong>
            {busy
              ? progress.stage === "installing"
                ? `Installing ${update.version}…`
                : `Downloading ${update.version}`
              : `Update ${update.version} ready`}
          </strong>
          <span>
            {error
              ? error
              : busy
                ? progress.stage === "installing"
                  ? "Restarting MailPines automatically…"
                  : progress.total > 0
                    ? `${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)} · ${progress.pct}%`
                    : "Downloading latest build…"
                : `${formatBytes(update.size)} · 1-click self-update`}
          </span>
        </div>

        {!busy && (
          <div className="update-banner-actions">
            <motion.button
              type="button"
              className="update-btn-primary"
              onClick={onInstall}
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.96 }}
            >
              <ArrowDownToLine size={13} />
              <span>Update</span>
            </motion.button>
            <button
              type="button"
              className="update-btn-dismiss"
              onClick={onDismiss}
              aria-label="Dismiss update banner"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {busy && (
        <div className="update-progress-track">
          <motion.div
            className="update-progress-fill"
            initial={{ width: "4%" }}
            animate={{ width: `${Math.max(5, progress.pct)}%` }}
            transition={{ ease: "easeOut", duration: 0.25 }}
          />
        </div>
      )}
    </motion.div>
  );
}

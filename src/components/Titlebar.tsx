import { getCurrentWindow } from "@tauri-apps/api/window";
import { motion } from "framer-motion";
import {
  Command,
  Globe,
  Maximize2,
  Minimize2,
  Minus,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

interface TitlebarProps {
  onOpenPalette: () => void;
  onOpenWorkspace: () => void;
  onRefresh: () => void;
  syncing: boolean;
  sseConnected: boolean;
  authenticated: boolean;
  closeToTray: boolean;
  workspaceName?: string;
}

export function Titlebar({
  onOpenPalette,
  onOpenWorkspace,
  onRefresh,
  syncing,
  sseConnected,
  authenticated,
  closeToTray,
  workspaceName,
}: TitlebarProps) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    win.isMaximized().then(setMaximized).catch(() => {});
    const unlisten = win.onResized(() => {
      win.isMaximized().then(setMaximized).catch(() => {});
    });
    return () => {
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  async function handleMinimize() {
    await getCurrentWindow().minimize();
  }

  async function handleMaximize() {
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setMaximized(await win.isMaximized());
  }

  async function handleClose() {
    const win = getCurrentWindow();
    if (closeToTray && authenticated) {
      await win.hide();
    } else {
      await win.close();
    }
  }

  return (
    <div className="titlebar" data-tauri-drag-region>
      <div className="titlebar-accent-beam" aria-hidden="true" />

      <div className="titlebar-left" data-tauri-drag-region>
        <motion.div
          className="tb-brand"
          data-tauri-drag-region
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        >
          <motion.img
            src="/logo-mark.png"
            alt="MailPines"
            className="tb-logo"
            whileHover={{ rotate: -8, scale: 1.09 }}
            whileTap={{ scale: 0.94 }}
            transition={{ type: "spring", stiffness: 440, damping: 20 }}
          />
          <span className="tb-wordmark" data-tauri-drag-region>
            mailpines
          </span>
          {workspaceName ? (
            <motion.span
              className="tb-workspace-tag"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
            >
              {workspaceName}
            </motion.span>
          ) : (
            <span className="tb-status-subtle" data-tauri-drag-region>
              <ShieldCheck size={12} />
              <span>Desktop</span>
            </span>
          )}
        </motion.div>
      </div>

      {authenticated && (
        <motion.div
          className="titlebar-center"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        >
          <motion.button
            type="button"
            className="tb-command-trigger"
            onClick={onOpenPalette}
            whileHover={{ scale: 1.018 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: "spring", stiffness: 460, damping: 28 }}
          >
            <Command size={13} className="tb-cmd-icon" />
            <span>Jump to mailbox, search mail, or run action…</span>
            <kbd>Ctrl K</kbd>
          </motion.button>
        </motion.div>
      )}

      <div className="titlebar-right">
        {authenticated && (
          <div className="tb-action-pill">
            <motion.button
              type="button"
              className="tb-icon-btn tb-live-btn"
              onClick={onRefresh}
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.93 }}
              title={
                sseConnected
                  ? "Live push connected — click to sync now"
                  : "Sync now"
              }
            >
              <span
                className={`live-dot ${sseConnected ? "live-on" : "live-off"}`}
              />
              <RefreshCw
                size={13.5}
                className={syncing ? "spin-icon" : undefined}
              />
            </motion.button>
            <motion.button
              type="button"
              className="tb-icon-btn"
              onClick={onOpenWorkspace}
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.93 }}
              title="Workspace, Domains & 7-day Recovery"
            >
              <Globe size={14.5} />
            </motion.button>
          </div>
        )}

        <div className="tb-window-controls">
          <motion.button
            type="button"
            className="tb-win-btn"
            onClick={handleMinimize}
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.9 }}
            aria-label="Minimize"
          >
            <Minus size={14} />
          </motion.button>
          <motion.button
            type="button"
            className="tb-win-btn"
            onClick={handleMaximize}
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.9 }}
            aria-label={maximized ? "Restore" : "Maximize"}
          >
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </motion.button>
          <motion.button
            type="button"
            className="tb-win-btn tb-win-close"
            onClick={handleClose}
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.9 }}
            aria-label={closeToTray && authenticated ? "Hide to tray" : "Close"}
            title={closeToTray && authenticated ? "Hide to tray" : "Close"}
          >
            <X size={14.5} />
          </motion.button>
        </div>
      </div>
    </div>
  );
}

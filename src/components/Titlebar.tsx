import { getCurrentWindow } from "@tauri-apps/api/window";
import { motion } from "framer-motion";
import {
  Command,
  Globe,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  RefreshCw,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

interface TitlebarProps {
  theme: "dark" | "light";
  onToggleTheme: () => void;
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
  theme,
  onToggleTheme,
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
      <div className="titlebar-left" data-tauri-drag-region>
        <div className="tb-brand" data-tauri-drag-region>
          <img src="/logo-mark.png" alt="MailPines" className="tb-logo" />
          <span className="tb-wordmark">mailpines</span>
          {workspaceName && (
            <span className="tb-workspace-tag">{workspaceName}</span>
          )}
        </div>
      </div>

      {authenticated && (
        <div className="titlebar-center">
          <motion.button
            type="button"
            className="tb-command-trigger"
            onClick={onOpenPalette}
            whileHover={{ scale: 1.015 }}
            whileTap={{ scale: 0.985 }}
          >
            <Command size={13} />
            <span>Jump to mailbox, search mail, or run action…</span>
            <kbd>Ctrl K</kbd>
          </motion.button>
        </div>
      )}

      <div className="titlebar-right">
        {authenticated && (
          <>
            <button
              type="button"
              className="tb-icon-btn tb-live-btn"
              onClick={onRefresh}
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
                size={14}
                className={syncing ? "spin-icon" : undefined}
              />
            </button>
            <button
              type="button"
              className="tb-icon-btn"
              onClick={onOpenWorkspace}
              title="Workspace, Domains & 7-day Recovery"
            >
              <Globe size={15} />
            </button>
          </>
        )}

        <motion.button
          type="button"
          className="tb-icon-btn"
          onClick={onToggleTheme}
          title={theme === "dark" ? "Switch to Warm Paper" : "Switch to Jet Ink"}
          whileTap={{ rotate: 180 }}
        >
          {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        </motion.button>

        <div className="tb-window-controls">
          <button
            type="button"
            className="tb-win-btn"
            onClick={handleMinimize}
            aria-label="Minimize"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="tb-win-btn"
            onClick={handleMaximize}
            aria-label={maximized ? "Restore" : "Maximize"}
          >
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            type="button"
            className="tb-win-btn tb-win-close"
            onClick={handleClose}
            aria-label={closeToTray && authenticated ? "Hide to tray" : "Close"}
            title={closeToTray && authenticated ? "Hide to tray" : "Close"}
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

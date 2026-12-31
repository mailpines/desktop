import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Server,
  ShieldCheck,
} from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api, parseApiError } from "../api";
import type { WorkspaceState } from "../types";

interface LoginViewProps {
  initialServer: string;
  onSuccess: (state: WorkspaceState, server: string) => void;
}

export function LoginView({ initialServer, onSuccess }: LoginViewProps) {
  const [server, setServer] = useState(
    initialServer || "https://mailpines.trqsh.uz"
  );
  const [googleAvailable, setGoogleAvailable] = useState(true);
  const [showServer, setShowServer] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [totpStep, setTotpStep] = useState(false);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState("");
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  useEffect(() => {
    let alive = true;
    api
      .getServerConfig(server)
      .then((cfg) => {
        if (alive && typeof cfg.google === "boolean") {
          setGoogleAvailable(cfg.google);
        }
      })
      .catch(() => {
        // Keep Google option visible by default for MailPines cloud
      });
    return () => {
      alive = false;
    };
  }, [server]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const state = await api.login(
        server,
        email.trim(),
        password,
        totpStep ? code.trim() : undefined
      );
      onSuccess(state, server.trim());
    } catch (err) {
      const parsed = parseApiError(err);
      if (parsed.totpRequired) {
        setTotpStep(true);
        setError("");
      } else {
        setError(parsed.message);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleLogin() {
    setError("");
    setGoogleLoading(true);
    try {
      const state = await api.googleLogin(server);
      onSuccess(state, server.trim());
    } catch (err) {
      const parsed = parseApiError(err);
      if (parsed.status !== 499) {
        setError(parsed.message);
      }
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleCancelGoogle() {
    await api.cancelGoogleLogin().catch(() => {});
    setGoogleLoading(false);
  }

  return (
    <div className="login-shell">
      {/* Left Brand Editorial Canvas — Signature MailPines Sun Yellow */}
      <motion.div
        className="login-hero"
        initial={{ opacity: 0, x: -24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const nx = (e.clientX - rect.left) / rect.width - 0.5;
          const ny = (e.clientY - rect.top) / rect.height - 0.5;
          setTilt({ rx: -ny * 14, ry: nx * 16 });
        }}
        onMouseLeave={() => setTilt({ rx: 0, ry: 0 })}
      >
        <div className="login-hero-top">
          <div className="login-brand-lockup">
            <img src="/logo-mark.png" alt="MailPines" />
            <span>mailpines</span>
          </div>
          <span className="login-version">Desktop · v0.2.0</span>
        </div>

        <div className="login-hero-art">
          <motion.div
            className="hero-pine-orbit"
            animate={{
              rotateX: tilt.rx,
              rotateY: tilt.ry,
            }}
            transition={{ type: "spring", stiffness: 140, damping: 18 }}
          >
            <motion.div
              className="hero-emblem-card"
              animate={{ y: [0, -10, 0] }}
              transition={{ duration: 4.6, repeat: Infinity, ease: "easeInOut" }}
            >
              <img src="/logo-mark.png" alt="" className="hero-emblem-img" />
            </motion.div>
            <motion.div
              className="hero-orbit-ring"
              animate={{ rotate: 360 }}
              transition={{ duration: 28, repeat: Infinity, ease: "linear" }}
            />
          </motion.div>

          <h1 className="login-headline">
            Mail that
            <span className="brush-accent">flies native.</span>
          </h1>
          <p className="login-subcopy">
            Instant local search, OS Keychain security, real-time push sync, and
            full custom-domain control—built for speed.
          </p>
        </div>

        <div className="login-ticker" aria-hidden="true">
          <div className="login-ticker-track">
            <span>YOUR DOMAIN</span>
            <span>✦</span>
            <span>YOUR INBOX</span>
            <span>✦</span>
            <span>OS KEYCHAIN</span>
            <span>✦</span>
            <span>LOCAL FTS5 SEARCH</span>
            <span>✦</span>
            <span>LIVE JMAP PUSH</span>
            <span>✦</span>
            <span>YOUR DOMAIN</span>
            <span>✦</span>
            <span>YOUR INBOX</span>
            <span>✦</span>
            <span>OS KEYCHAIN</span>
            <span>✦</span>
            <span>LOCAL FTS5 SEARCH</span>
            <span>✦</span>
            <span>LIVE JMAP PUSH</span>
            <span>✦</span>
          </div>
        </div>
      </motion.div>

      {/* Right Jet Ink Auth Surface */}
      <div className="login-panel">
        <AnimatePresence mode="wait">
          {googleLoading ? (
            <motion.div
              key="google-wait"
              className="login-card google-wait-card"
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -8 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
            >
              <div className="google-wait-orbit">
                <motion.div
                  className="google-wait-ring"
                  animate={{ rotate: 360 }}
                  transition={{ duration: 2.6, repeat: Infinity, ease: "linear" }}
                />
                <img src="/google-g.png" alt="Google" className="google-wait-g" />
              </div>
              <h2>Continue in your browser</h2>
              <p>
                Choose your Google account in the browser tab that just opened.
                MailPines Desktop will sign you in automatically.
              </p>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void handleCancelGoogle()}
              >
                Cancel sign-in
              </button>
            </motion.div>
          ) : (
            <motion.form
              key="login-form"
              className="login-card"
              onSubmit={handleSubmit}
              initial={{ opacity: 0, y: 20, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="login-card-head">
                <h2>{totpStep ? "Two-factor check" : "Welcome back"}</h2>
                <p>
                  {totpStep
                    ? "Enter the 6-digit code from your authenticator app or a recovery code."
                    : "Sign in to your MailPines workspace."}
                </p>
              </div>

              <AnimatePresence mode="wait">
                {error && (
                  <motion.div
                    key="login-err"
                    className="form-error"
                    initial={{ opacity: 0, y: -6, height: 0 }}
                    animate={{ opacity: 1, y: 0, height: "auto" }}
                    exit={{ opacity: 0, y: -6, height: 0 }}
                  >
                    {error}
                  </motion.div>
                )}
              </AnimatePresence>

              {!totpStep && googleAvailable && (
                <>
                  <motion.button
                    type="button"
                    className="btn-google"
                    disabled={loading}
                    onClick={() => void handleGoogleLogin()}
                    whileHover={{ scale: 1.015, y: -1 }}
                    whileTap={{ scale: 0.985 }}
                  >
                    <img src="/google-g.png" alt="" className="google-g-icon" />
                    <span>Continue with Google</span>
                    <ExternalLink size={14} className="google-ext" />
                  </motion.button>

                  <div className="auth-divider">
                    <span>or continue with password</span>
                  </div>
                </>
              )}

              <AnimatePresence mode="wait">
                {!totpStep ? (
                  <motion.div
                    key="step-creds"
                    className="login-fields"
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.22 }}
                  >
                    <label className="field">
                      <span>Workspace email</span>
                      <input
                        type="email"
                        required
                        autoFocus
                        placeholder="you@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                    </label>

                    <label className="field">
                      <span>Password</span>
                      <div className="pw-wrap">
                        <input
                          type={showPw ? "text" : "password"}
                          required
                          placeholder="Enter your password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                        />
                        <button
                          type="button"
                          className="pw-eye"
                          onClick={() => setShowPw((v) => !v)}
                          aria-label={showPw ? "Hide password" : "Show password"}
                        >
                          {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </label>

                    <button
                      type="button"
                      className="server-toggle"
                      onClick={() => setShowServer((v) => !v)}
                    >
                      <Server size={13} />
                      <span>Server: {server.replace(/^https?:\/\//, "")}</span>
                    </button>

                    <AnimatePresence>
                      {showServer && (
                        <motion.label
                          className="field"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                        >
                          <span>Portal server URL</span>
                          <input
                            type="url"
                            required
                            placeholder="https://mailpines.trqsh.uz"
                            value={server}
                            onChange={(e) => setServer(e.target.value)}
                          />
                        </motion.label>
                      )}
                    </AnimatePresence>
                  </motion.div>
                ) : (
                  <motion.div
                    key="step-totp"
                    className="login-fields"
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16 }}
                    transition={{ duration: 0.22 }}
                  >
                    <label className="field">
                      <span>Authenticator or recovery code</span>
                      <div className="pw-wrap">
                        <KeyRound size={16} className="input-lead-icon" />
                        <input
                          type="text"
                          required
                          autoFocus
                          className="totp-input"
                          placeholder="123 456"
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                        />
                      </div>
                    </label>
                    <button
                      type="button"
                      className="server-toggle"
                      onClick={() => {
                        setTotpStep(false);
                        setCode("");
                      }}
                    >
                      ← Back to email & password
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <motion.button
                type="submit"
                className="btn-sun login-submit"
                disabled={loading}
                whileHover={{ scale: 1.015, y: -1 }}
                whileTap={{ scale: 0.985 }}
              >
                <span>
                  {loading
                    ? "Signing in…"
                    : totpStep
                      ? "Verify & open inbox"
                      : "Sign in to workspace"}
                </span>
                <ArrowRight size={17} />
              </motion.button>

              <div className="login-security-note">
                <ShieldCheck size={14} />
                <span>
                  Stored natively in your OS Keychain · Revocable anytime in
                  Active Sessions
                </span>
              </div>
              <div className="login-security-note muted-note">
                <Lock size={13} />
                <span>End-to-end TLS · Zero ads · Zero telemetry</span>
              </div>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

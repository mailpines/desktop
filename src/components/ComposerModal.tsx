import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import Underline from "@tiptap/extension-underline";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { motion } from "framer-motion";
import {
  Bold,
  Code2,
  Italic,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Paperclip,
  Quote,
  Save,
  Send,
  Underline as UnderlineIcon,
  X,
} from "lucide-react";
import { DragEvent, useEffect, useRef, useState } from "react";
import { api, formatBytes, parseApiError } from "../api";
import type { ComposeDraft } from "../types";

type ComposerMode = "rich" | "plain" | "html";

interface ComposerModalProps {
  draft: ComposeDraft;
  senderOptions: { address: string; label: string }[];
  onClose: () => void;
  onSent: (info: { action: "send" | "draft"; to: string }) => void;
}

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export function ComposerModal({
  draft,
  senderOptions,
  onClose,
  onSent,
}: ComposerModalProps) {
  const [from, setFrom] = useState(draft.from || draft.mailbox);
  const [to, setTo] = useState(draft.to);
  const [subject, setSubject] = useState(draft.subject);
  const [mode, setMode] = useState<ComposerMode>(draft.html ? "rich" : "rich");
  const [plainBody, setPlainBody] = useState(draft.body);
  const [htmlSource, setHtmlSource] = useState(
    draft.html || (draft.body ? `<p>${draft.body.replace(/\n/g, "<br/>")}</p>` : "")
  );
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [attachment, setAttachment] = useState<{
    name: string;
    size: number;
    base64: string;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      Link.configure({ openOnClick: false }),
      Placeholder.configure({
        placeholder: "Write something crisp… (Ctrl+Enter to send)",
      }),
    ],
    content:
      draft.html ||
      (draft.body
        ? `<p>${draft.body
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/\n/g, "<br/>")}</p>`
        : ""),
  });

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void submit("send");
      } else if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function switchMode(next: ComposerMode) {
    if (next === mode) return;
    if (mode === "rich" && editor) {
      const h = editor.getHTML();
      const t = editor.getText();
      setHtmlSource(h);
      setPlainBody(t);
    } else if (mode === "plain" && next === "rich" && editor) {
      const html = plainBody
        ? `<p>${plainBody
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/\n/g, "<br/>")}</p>`
        : "";
      editor.commands.setContent(html);
      setHtmlSource(html);
    } else if (mode === "html" && next === "rich" && editor) {
      editor.commands.setContent(htmlSource);
    }
    setMode(next);
  }

  function handleFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setError("Attachments can be up to 5 MB.");
      return;
    }
    setError("");
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      const b64 = idx >= 0 ? result.slice(idx + 1) : result;
      setAttachment({ name: file.name, size: file.size, base64: b64 });
    };
    reader.readAsDataURL(file);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    handleFile(e.dataTransfer.files?.[0]);
  }

  async function submit(action: "send" | "draft") {
    if (sending) return;
    if (action === "send" && !to.trim()) {
      setError("Add at least one recipient.");
      return;
    }
    setError("");
    setSending(true);
    try {
      let bodyText = plainBody;
      let htmlOut: string | undefined;
      if (mode === "rich" && editor) {
        bodyText = editor.getText();
        const rawHtml = editor.getHTML();
        if (rawHtml && rawHtml !== "<p></p>") {
          htmlOut = rawHtml;
        }
      } else if (mode === "html") {
        htmlOut = htmlSource;
        bodyText = plainBody || "";
      }
      await api.mailCompose({
        mailbox: draft.mailbox,
        action,
        from,
        to: to.trim(),
        subject: subject.trim(),
        body: bodyText,
        html: htmlOut,
        reply: draft.replyId,
        fileName: attachment?.name,
        data: attachment?.base64,
      });
      onSent({ action, to: to.trim() });
    } catch (err) {
      setError(parseApiError(err).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <motion.div
      className={`composer-dock ${expanded ? "composer-expanded" : ""}`}
      initial={{ opacity: 0, y: 36, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 28, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 360, damping: 30 }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {dragging && (
        <div className="composer-drop-overlay">
          <Paperclip size={26} />
          <span>Drop file to attach (max 5 MB)</span>
        </div>
      )}

      <div className="composer-head">
        <div className="composer-title">
          <span className="composer-dot" />
          <strong>{draft.replyId ? "Reply" : "New message"}</strong>
        </div>
        <div className="composer-head-actions">
          <button
            type="button"
            className="icon-ghost"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? "Dock bottom-right" : "Expand composer"}
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button
            type="button"
            className="icon-ghost"
            onClick={onClose}
            title="Discard"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {error && <div className="composer-error">{error}</div>}

      <div className="composer-meta">
        <label className="composer-row">
          <span>From</span>
          <select value={from} onChange={(e) => setFrom(e.target.value)}>
            {senderOptions.map((opt) => (
              <option key={opt.address} value={opt.address}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="composer-row">
          <span>To</span>
          <input
            type="text"
            autoFocus={!draft.to}
            placeholder="recipient@domain.com, team@domain.com"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <label className="composer-row">
          <span>Subject</span>
          <input
            type="text"
            placeholder="Subject line"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </label>
      </div>

      <div className="composer-toolbar">
        <div className="composer-mode-tabs">
          {(["rich", "plain", "html"] as ComposerMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={mode === m ? "active" : ""}
              onClick={() => switchMode(m)}
            >
              {m === "rich" ? "Rich text" : m === "plain" ? "Plain" : "HTML"}
              {mode === m && (
                <motion.span
                  layoutId="composer-mode-pill"
                  className="mode-pill-bg"
                  transition={{ type: "spring", stiffness: 450, damping: 32 }}
                />
              )}
            </button>
          ))}
        </div>

        {mode === "rich" && editor && (
          <div className="tiptap-controls">
            <button
              type="button"
              className={editor.isActive("bold") ? "on" : ""}
              onClick={() => editor.chain().focus().toggleBold().run()}
              title="Bold"
            >
              <Bold size={14} />
            </button>
            <button
              type="button"
              className={editor.isActive("italic") ? "on" : ""}
              onClick={() => editor.chain().focus().toggleItalic().run()}
              title="Italic"
            >
              <Italic size={14} />
            </button>
            <button
              type="button"
              className={editor.isActive("underline") ? "on" : ""}
              onClick={() => editor.chain().focus().toggleUnderline().run()}
              title="Underline"
            >
              <UnderlineIcon size={14} />
            </button>
            <button
              type="button"
              className={editor.isActive("bulletList") ? "on" : ""}
              onClick={() => editor.chain().focus().toggleBulletList().run()}
              title="Bullets"
            >
              <List size={14} />
            </button>
            <button
              type="button"
              className={editor.isActive("orderedList") ? "on" : ""}
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              title="Numbered list"
            >
              <ListOrdered size={14} />
            </button>
            <button
              type="button"
              className={editor.isActive("blockquote") ? "on" : ""}
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
              title="Quote"
            >
              <Quote size={14} />
            </button>
            <button
              type="button"
              className={editor.isActive("codeBlock") ? "on" : ""}
              onClick={() => editor.chain().focus().toggleCodeBlock().run()}
              title="Code block"
            >
              <Code2 size={14} />
            </button>
          </div>
        )}
      </div>

      <div className="composer-editor-area">
        {mode === "rich" && <EditorContent editor={editor} className="tiptap-wrap" />}
        {mode === "plain" && (
          <textarea
            className="composer-textarea"
            placeholder="Write your plain-text message…"
            value={plainBody}
            onChange={(e) => setPlainBody(e.target.value)}
          />
        )}
        {mode === "html" && (
          <textarea
            className="composer-textarea mono-code"
            placeholder="<p>Write clean HTML email markup…</p>"
            value={htmlSource}
            onChange={(e) => setHtmlSource(e.target.value)}
          />
        )}
      </div>

      {attachment && (
        <motion.div
          className="composer-att-chip"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <Paperclip size={13} />
          <span>{attachment.name}</span>
          <small>{formatBytes(attachment.size)}</small>
          <button
            type="button"
            onClick={() => setAttachment(null)}
            aria-label="Remove attachment"
          >
            <X size={13} />
          </button>
        </motion.div>
      )}

      <div className="composer-foot">
        <div className="composer-foot-left">
          <input
            ref={fileRef}
            type="file"
            hidden
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          <button
            type="button"
            className="btn-ghost"
            onClick={() => fileRef.current?.click()}
          >
            <Paperclip size={14} />
            <span>Attach</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={sending}
            onClick={() => void submit("draft")}
          >
            <Save size={14} />
            <span>Save draft</span>
          </button>
        </div>

        <motion.button
          type="button"
          className="btn-sun"
          disabled={sending}
          onClick={() => void submit("send")}
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.97 }}
        >
          <Send size={14} />
          <span>{sending ? "Sending…" : "Send"}</span>
        </motion.button>
      </div>
    </motion.div>
  );
}

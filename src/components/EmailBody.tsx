import DOMPurify from "dompurify";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef, useState } from "react";

const readerDocument = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<style>
  :root { color-scheme: light; background: transparent; color: #1a1b1f; }
  :root[data-mode="paper"] { color-scheme: light; background: #ffffff; color: #1f2328; }
  :root[data-mode="dark"] { color-scheme: dark; background: #14161a; color: #ecebe6; }
  body {
    display: flow-root; margin: 0; padding: 2px 0;
    font: 15px/1.68 system-ui, -apple-system, "Segoe UI", sans-serif;
    overflow-wrap: anywhere;
  }
  :root[data-mode="paper"] body { padding: 20px 24px; }
  body, body * {
    box-sizing: border-box; max-width: 100% !important; min-width: 0 !important;
  }
  :root[data-mode="dark"] a { color: #f6d400; text-decoration-color: #f6d40066; }
  :root[data-mode="light"] a, :root[data-mode="paper"] a { color: #0d0d0d; text-decoration-color: #fd6502; }
  :root[data-mode="dark"] blockquote {
    border-left: 2px solid #353946 !important;
    color: #9e9fa8 !important;
    padding-left: 12px !important;
    margin: 12px 0 12px 2px !important;
  }
  :root[data-mode="light"] blockquote, :root[data-mode="paper"] blockquote {
    border-left: 2px solid #d5d7de !important;
    color: #5b606c !important;
    padding-left: 12px !important;
    margin: 12px 0 12px 2px !important;
  }
  img { height: auto !important; border-radius: 6px; }
  pre { white-space: pre-wrap !important; }
  blockquote { margin-inline: 1em; }
</style>
<body></body>`;

type InlineImage = (cid: string) => Promise<string> | undefined;

function isStyledHTML(content: DocumentFragment): boolean {
  if (content.querySelector("style, table, img, [bgcolor], [color]")) {
    return true;
  }
  for (const el of content.querySelectorAll("[style]")) {
    if (el.tagName === "BLOCKQUOTE") continue;
    const style = el.getAttribute("style") || "";
    if (/(?:^|;)\s*(?:background|background-color|color)\s*:/i.test(style)) {
      return true;
    }
  }
  return false;
}

function sanitizeEmail(html: string, inlineImage: InlineImage) {
  const content = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORCE_BODY: true,
    ALLOWED_TAGS: [
      "a", "abbr", "address", "b", "blockquote", "br", "caption", "center",
      "code", "col", "colgroup", "dd", "del", "div", "dl", "dt", "em",
      "figure", "figcaption", "font", "footer", "h1", "h2", "h3", "h4",
      "h5", "h6", "header", "hr", "i", "img", "ins", "li", "main", "ol",
      "p", "pre", "s", "section", "small", "span", "strong", "style", "sub",
      "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul", "wbr",
    ],
    ALLOWED_ATTR: [
      "align", "alt", "bgcolor", "border", "cellpadding", "cellspacing",
      "class", "color", "colspan", "dir", "face", "height", "href", "lang",
      "role", "rowspan", "scope", "size", "src", "start", "style", "title",
      "valign", "width",
    ],
    ALLOW_DATA_ATTR: false,
  });
  if (!content) throw new Error("Unable to sanitize message.");

  for (const link of content.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href") || "";
    if (!/^(https?:\/\/|mailto:|tel:)/i.test(href)) {
      link.removeAttribute("href");
      continue;
    }
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }

  let blocked = false;
  for (const image of content.querySelectorAll("img")) {
    const src = image.getAttribute("src") || "";
    if (/^data:image\/(png|gif|jpeg|webp|avif);base64,/i.test(src)) continue;
    image.removeAttribute("src");
    const cidPromise = /^cid:/i.test(src) && inlineImage(src.slice(4));
    if (cidPromise) {
      cidPromise
        .then((val) => {
          image.src = val;
        })
        .catch(() => image.replaceWith(image.alt));
    } else {
      if (src) blocked = true;
      image.replaceWith(image.alt);
    }
  }
  return { content, blocked, styled: isStyledHTML(content) };
}

export function EmailBody({
  html,
  text,
  clipped,
  theme,
  inlineImage,
}: {
  html?: string;
  text: string;
  clipped?: boolean;
  theme: "dark" | "light";
  inlineImage: InlineImage;
}) {
  const [plain, setPlain] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [styled, setStyled] = useState(false);
  const [failed, setFailed] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const observer = useRef<ResizeObserver | null>(null);

  useEffect(() => {
    setPlain(false);
    setBlocked(false);
    setStyled(false);
    setFailed(false);
  }, [html, text]);

  useEffect(() => () => observer.current?.disconnect(), []);

  useEffect(() => {
    const doc = frameRef.current?.contentDocument;
    if (doc) doc.documentElement.dataset.mode = styled ? "paper" : theme;
  }, [theme, styled]);

  if (!html || failed || !DOMPurify.isSupported) {
    return (
      <div className="email-prose" dir="auto">
        {text || "(Empty message)"}
      </div>
    );
  }

  function onFrameLoad(frame: HTMLIFrameElement) {
    frameRef.current = frame;
    const doc = frame.contentDocument;
    const body = doc?.body;
    if (!doc || !body || !html) {
      setFailed(true);
      return;
    }
    try {
      const { content, blocked: isBlocked, styled: isStyled } = sanitizeEmail(
        html,
        inlineImage
      );
      doc.documentElement.dataset.mode = isStyled ? "paper" : theme;
      body.replaceChildren(content);

      // Route clicks on external links cleanly to the user's native OS browser.
      body.addEventListener("click", (ev) => {
        const anchor = (ev.target as HTMLElement | null)?.closest("a[href]");
        if (!anchor) return;
        const href = anchor.getAttribute("href");
        if (href && /^(https?:\/\/|mailto:|tel:)/i.test(href)) {
          ev.preventDefault();
          void openUrl(href).catch(() => {});
        }
      });

      if (!body.innerText.trim() && !body.querySelector("img") && text) {
        setFailed(true);
        return;
      }
      setBlocked(isBlocked);
      setStyled(isStyled);
      observer.current?.disconnect();
      observer.current = new ResizeObserver(() => {
        frame.style.height = Math.min(100000, body.offsetHeight + 8) + "px";
      });
      observer.current.observe(body);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className={`email-body-wrap ${styled ? "paper-card" : ""}`}>
      {!plain && blocked && (
        <div className="email-privacy-bar">
          External tracking images blocked for your privacy
        </div>
      )}
      {plain && (
        <div className="email-prose" dir="auto">
          {text}
        </div>
      )}
      <iframe
        key={html.slice(0, 80) + html.length}
        hidden={plain}
        title="Message content"
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        srcDoc={readerDocument}
        onLoad={(ev) => onFrameLoad(ev.currentTarget)}
      />
      {!plain && clipped && (
        <small className="email-clipped">[Message clipped at 512 KB]</small>
      )}
      {text && (
        <div className="email-mode-toggle">
          <button type="button" onClick={() => setPlain((v) => !v)}>
            {plain ? "Show formatted email" : "Show plain text"}
          </button>
        </div>
      )}
    </div>
  );
}

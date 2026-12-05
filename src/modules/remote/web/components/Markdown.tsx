import type { HighlightedNode } from "@/components/ai-elements/chat-code-lezer";
import { Icon } from "@/modules/remote/web/components/Icon";
import { copyText } from "@/modules/remote/web/lib/clipboard";
import {
  createContext,
  isValidElement,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import { Streamdown } from "streamdown";

// Not imported from ai-elements/markdown-code: that module brings the
// desktop's chat store along, which the phone page must not load.
function markdownCodeText(children?: ReactNode): string {
  if (children == null || typeof children === "boolean") return "";
  if (typeof children === "string" || typeof children === "number")
    return String(children);
  if (Array.isArray(children)) return children.map(markdownCodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(children))
    return markdownCodeText(children.props.children);
  return "";
}

/** True while the reply is still being written: code is not highlighted yet. */
const StreamingContext = createContext(false);

const LANGUAGE_LABELS: Record<string, string> = {
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  shellscript: "bash",
  js: "javascript",
  ts: "typescript",
  py: "python",
  rs: "rust",
  yml: "yaml",
  md: "markdown",
  ps1: "powershell",
  pwsh: "powershell",
};

export function codeLanguageLabel(raw: string | null): string {
  const lower = (raw ?? "").toLowerCase();
  return LANGUAGE_LABELS[lower] ?? (lower || "text");
}

/** Lines of a diff coloured by their first character, as git prints them. */
function diffLines(code: string): ReactNode {
  return code.split("\n").map((line, i) => {
    const tone =
      line.startsWith("+++") || line.startsWith("---")
        ? "r-diff-file"
        : line.startsWith("+")
          ? "r-diff-add"
          : line.startsWith("-")
            ? "r-diff-del"
            : line.startsWith("@@")
              ? "r-diff-hunk"
              : null;
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: lines of a static block.
      <span key={i} className={tone ?? undefined}>
        {line}
        {"\n"}
      </span>
    );
  });
}

function Highlighted({ code, lang }: { code: string; lang: string }) {
  const streaming = useContext(StreamingContext);
  const [nodes, setNodes] = useState<HighlightedNode[] | null>(null);
  useEffect(() => {
    if (streaming) return;
    let stale = false;
    void import("@/components/ai-elements/chat-code-lezer")
      .then(({ highlight }) => highlight(code, lang))
      .then((result) => {
        if (!stale) setNodes(result);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [code, lang, streaming]);
  if (lang === "diff" || lang === "patch") return <>{diffLines(code)}</>;
  if (!nodes) return <>{code}</>;
  return (
    <>
      {nodes.map((node, i) =>
        node.kind === "break" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: tokens of a static block.
          <br key={i} />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: tokens of a static block.
          <span key={i} className={node.cls || undefined}>
            {node.value}
          </span>
        ),
      )}
    </>
  );
}

function CodeBlock({ code, lang }: { code: string; lang: string | null }) {
  const label = codeLanguageLabel(lang);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="r-code" data-noswipe>
      <div className="r-code-head">
        <span className="r-code-lang">{label}</span>
        <button
          type="button"
          className="r-code-copy"
          aria-label={`Copy the ${label} code`}
          onClick={(event) => {
            event.stopPropagation();
            void copyText(code).then(setCopied);
          }}
        >
          <Icon name={copied ? "check" : "copy"} size={14} />
          {copied === null ? "Copy" : copied ? "Copied" : "Not copied"}
        </button>
      </div>
      <pre className="r-code-body">
        <code>
          <Highlighted code={code} lang={label} />
        </code>
      </pre>
    </div>
  );
}

/** Inline code stays a pill; fenced blocks get a header with copy. */
function Code({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  const fenced = className?.match(/language-([\w+#.-]+)/);
  const text = markdownCodeText(children);
  // A fence without a language still ends in a newline; inline code never does.
  if (!fenced && !text.includes("\n"))
    return <code className="r-code-inline">{children}</code>;
  return (
    <CodeBlock code={text.replace(/\n$/, "")} lang={fenced?.[1] ?? null} />
  );
}

/** Links open in the phone's browser; the shell hands them over. */
function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const safe = href && /^(https?:|mailto:)/i.test(href) ? href : undefined;
  if (!safe) return <span className="r-md-link-dead">{children}</span>;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer"
      className="r-md-link"
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </a>
  );
}

const COMPONENTS = { code: Code, a: Link };

/**
 * A reply's Markdown as the desktop renders it (Streamdown, GFM), sized for
 * the phone: tables and code scroll sideways, code blocks copy on their own,
 * and a reply still being written closes its open marks as it goes.
 */
export const Markdown = memo(function Markdown({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  return (
    <StreamingContext.Provider value={streaming}>
      <Streamdown
        className="r-md"
        mode={streaming ? "streaming" : "static"}
        parseIncompleteMarkdown={streaming}
        isAnimating={streaming}
        controls={false}
        linkSafety={{ enabled: false }}
        components={COMPONENTS}
      >
        {text}
      </Streamdown>
    </StreamingContext.Provider>
  );
});

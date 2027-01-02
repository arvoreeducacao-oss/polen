import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { PictureIcon } from "./icons.tsx";
import { createContext, memo, useContext, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import ReactMarkdown, { type Options } from "react-markdown";
import { Link, useInRouterContext } from "react-router";
import { agentSubjectIdOfLink } from "@polen/shared";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { useI18n } from "../lib/i18n.tsx";
import "./markdown-extras.css";
import { FileLink } from "./file-link.tsx";
import { markdownUrlTransform, outsideImageHost, storedFileSource, storedImageSource } from "./markdown-image.ts";
import { prepareMath } from "./math-text.ts";
import { MathView } from "./math-view.tsx";
import { MermaidBlock } from "./mermaid-block.tsx";
import { remarkTextLinks, type KnownChannels } from "./text-links.ts";

type Highlighter = (code: string, lang: string, dark: boolean) => Promise<string>;

let highlighterPromise: Promise<Highlighter> | null = null;

function loadHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= import("shiki").then((shiki) => async (code, lang, dark) => {
    const theme = dark ? "github-dark-default" : "github-light-default";
    const language = (shiki.bundledLanguages as Record<string, unknown>)[lang] ? lang : "text";
    return shiki.codeToHtml(code, { lang: language, theme });
  });
  return highlighterPromise;
}

function CodeBlock({ code, lang, streaming }: { code: string; lang: string; streaming: boolean }) {
  const { t } = useI18n();
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const dark = document.documentElement.dataset.theme === "dark";

  useEffect(() => {
    if (streaming) return;
    let cancelled = false;
    void loadHighlighter()
      .then((highlight) => highlight(code, lang, dark))
      .then((result) => {
        if (!cancelled) setHtml(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [code, lang, dark, streaming]);

  const copy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="codeblock">
      <div className="bar">
        <span className="mono">{lang || "text"}</span>
        <span className="sp" />
        <button
          className="ib"
          style={{ width: 26, height: 26 }}
          onClick={copy}
          aria-label={copied ? t("common.copied") : t("common.copy")}
        >
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
        </button>
      </div>
      {html && !streaming ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre>
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

const InsideLink = createContext(false);

export type SubjectLinkRenderer = (input: { subjectId: string; href: string; children: ReactNode }) => ReactNode;

export const SubjectLinkContext = createContext<SubjectLinkRenderer | null>(null);

export const TextLinksContext = createContext<KnownChannels | null>(null);

export function MarkdownLinks({
  renderSubject,
  channels,
  children,
}: {
  renderSubject: SubjectLinkRenderer;
  channels: KnownChannels;
  children: ReactNode;
}) {
  return (
    <SubjectLinkContext.Provider value={renderSubject}>
      <TextLinksContext.Provider value={channels}>{children}</TextLinksContext.Provider>
    </SubjectLinkContext.Provider>
  );
}

function MarkdownLink({ node: _node, ...props }: ComponentProps<"a"> & { node?: unknown }) {
  const renderSubject = useContext(SubjectLinkContext);
  const subjectId = typeof props.href === "string" ? agentSubjectIdOfLink(props.href) : null;
  if (subjectId && renderSubject && typeof props.href === "string")
    return <>{renderSubject({ subjectId, href: props.href, children: props.children })}</>;
  if (typeof props.href === "string" && isDriveItemPath(props.href))
    return <DriveItemLink {...props} href={props.href} />;
  const source = typeof props.href === "string" ? storedFileSource(props.href) : null;
  if (source) return <FileLink source={source}>{props.children}</FileLink>;
  return (
    <InsideLink.Provider value>
      <a {...props} target="_blank" rel="noopener noreferrer" />
    </InsideLink.Provider>
  );
}

export function isDriveItemPath(href: string): boolean {
  return /^\/drive\/[if]\/[\w-]+(\?[^#\s]*)?$/.test(href);
}

function DriveItemLink({ href, children, className, title }: ComponentProps<"a"> & { href: string }) {
  const inRouter = useInRouterContext();
  if (!inRouter)
    return (
      <a href={href} className={className} title={title} data-el="drive-link">
        {children}
      </a>
    );
  return (
    <Link to={href} className={className} title={title} data-el="drive-link">
      {children}
    </Link>
  );
}

function MarkdownImage({ src, alt, title }: { src?: unknown; alt?: string; title?: string }) {
  const { t } = useI18n();
  const insideLink = useContext(InsideLink);
  const url = typeof src === "string" ? src : "";
  const stored = storedImageSource(url);
  if (stored) return <img src={stored} alt={alt ?? ""} title={title} loading="lazy" />;
  const host = outsideImageHost(url);
  const label = host
    ? alt
      ? t("chat.outsideImageNamed", { name: alt, host })
      : t("chat.outsideImage", { host })
    : alt || t("chat.imageNotShown");
  const content = (
    <>
      <PictureIcon size={14} aria-hidden />
      <span>{label}</span>
    </>
  );
  if (!host || insideLink) {
    return (
      <span className="outside-image" title={t("chat.outsideImageHelp")}>
        {content}
      </span>
    );
  }
  return (
    <a
      className="outside-image"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={t("chat.outsideImageHelp")}
    >
      {content}
    </a>
  );
}

type RemarkPlugins = NonNullable<Options["remarkPlugins"]>;

const remarkPlugins: RemarkPlugins = [remarkGfm, [remarkMath, { singleDollarTextMath: false }]];

function MarkdownImpl({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const channels = useContext(TextLinksContext);
  const plugins: RemarkPlugins = channels ? [...remarkPlugins, [remarkTextLinks, { channels }]] : remarkPlugins;
  return (
    <div className="prose">
      <ReactMarkdown
        remarkPlugins={plugins}
        urlTransform={markdownUrlTransform}
        components={{
          a: MarkdownLink,
          img: ({ src, alt, title }: ComponentProps<"img"> & { node?: unknown }) => (
            <MarkdownImage src={src} alt={alt} title={title} />
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children, node: _node, ...props }: ComponentProps<"code"> & { node?: unknown }) => {
            const content = String(children ?? "");
            if (className?.includes("math-inline")) return <MathView tex={content} display={false} />;
            if (className?.includes("math-display")) return <MathView tex={content.replace(/\n$/, "")} display />;
            const match = /language-([\w+-]+)/.exec(className ?? "");
            const isBlock = Boolean(match) || content.includes("\n");
            if (!isBlock) {
              return (
                <code className={className} {...props}>
                  {children}
                </code>
              );
            }
            const lang = match?.[1] ?? "";
            const code = content.replace(/\n$/, "");
            if (lang === "mermaid" && !streaming) return <MermaidBlock code={code} />;
            return <CodeBlock code={code} lang={lang} streaming={streaming} />;
          },
        }}
      >
        {prepareMath(text)}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownImpl);

import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Markdown aus Nutzereingaben. react-markdown gibt HTML im Text nur als Text
 * aus und entfernt unsichere Links; Bilder lädt die Seite nicht (CSP).
 */
const components: Components = {
  h1: ({ children }) => (
    <h3 className="mt-6 mb-2 font-display text-base font-semibold first:mt-0">{children}</h3>
  ),
  h2: ({ children }) => (
    <h3 className="mt-6 mb-2 font-display text-base font-semibold first:mt-0">{children}</h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-4 mb-1 font-display text-sm font-semibold">{children}</h4>
  ),
  p: ({ children }) => <p className="my-2">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="my-2 list-decimal space-y-1 pl-5">
      {children}
    </ol>
  ),
  a: ({ children, href }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-gold-text underline hover:text-gold"
    >
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-gold pl-3 text-muted">{children}</blockquote>
  ),
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded border border-border bg-bg p-3 text-xs">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto">
      <table className="border-collapse text-xs [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:text-muted">
        {children}
      </table>
    </div>
  ),
};

export function MarkdownText({ text }: { text: string }) {
  return (
    <div className="max-w-3xl break-words text-sm leading-relaxed">
      <Markdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]} components={components}>
        {text}
      </Markdown>
    </div>
  );
}

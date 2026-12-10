/**
 * Responsibility: Renders an Ask AI answer's Markdown as React elements:
 *   paragraphs, headings, lists, tables, code and links the app trusts.
 * Layer: UI. Presentation only: no parsing, no state, no focus handling.
 * Dependencies: react, ./markdownParse, src/styles/markdown.css.
 *
 * Every node becomes an element or a text child, never HTML, so React
 * escapes whatever the model writes. No attribute, class or id is built from
 * the answer's text: classes come from fixed lookups, and the only
 * attributes taken from the answer are the addresses markdownParse accepted.
 */
import {
  createContext,
  memo,
  useContext,
  useMemo,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  inlineText,
  parseMarkdown,
  plainText,
  type Align,
  type Block,
  type Inline,
  type ListItem,
} from "./markdownParse";
import "../styles/markdown.css";

type Navigate = (path: string) => void;
type InAppLink = Extract<Inline, { kind: "link"; external: false }>;
type OutsideLink = Extract<Inline, { kind: "link"; external: true }>;

interface LinkRules {
  onNavigate?: Navigate;
  canOpen?: (path: string) => boolean;
}

// A column whose every cell is this short (a registration, a date, a
// number) stays on one line; longer text columns wrap to fit the card.
const COMPACT_CELL_LENGTH = 14;
// A lookup, not a template: the class never contains text from the answer.
const ALIGN_CLASS: Record<Align, string> = {
  left: "",
  center: "md-center",
  right: "md-right",
};

const LinkRulesContext = createContext<LinkRules>({});

/** What `Markdown` takes. */
export interface MarkdownProps {
  /** The Markdown, untrusted. */
  text: string;
  /** Opens an in-app path after a plain click; see `canOpen`. */
  onNavigate?: Navigate;
  /**
   * Whether this person can open the in-app path. Without it, when it throws,
   * or when it returns anything but true (a Promise included), an in-app link
   * shows as its words alone.
   */
  canOpen?: (path: string) => boolean;
}

/**
 * An answer's Markdown, formatted. An outside link opens in a new tab and
 * shows its host. An in-app link is a link only when `canOpen` allows its
 * path; a plain click then calls `onNavigate`, and a modified or middle
 * click keeps the browser's own meaning. An answer that cannot be parsed
 * safely shows as one block of plain text.
 *
 * Memoised: a thread keeps every answer on the page, and this skips the
 * rebuild of each one when its parent re-renders with the same props. That
 * holds only while `text`, `onNavigate` and `canOpen` keep their identity
 * between renders, so pass functions that are defined once or memoised.
 *
 * @param props - See `MarkdownProps`.
 * @returns A `.md` container of the blocks.
 */
export const Markdown = memo(function Markdown({
  text,
  onNavigate,
  canOpen,
}: MarkdownProps) {
  // `text` comes from a caller's record, not from this file's types: a value
  // that is not a string is that caller's bug, and it must not take the
  // sidebar down, least of all in the fallback that cleans it again.
  const source = typeof text === "string" ? text : "";
  const blocks = useMemo(() => parseOrPlain(source), [source]);
  const rules = useMemo(() => ({ onNavigate, canOpen }), [onNavigate, canOpen]);
  return (
    <LinkRulesContext.Provider value={rules}>
      <div className="md">{renderBlocks(blocks)}</div>
    </LinkRulesContext.Provider>
  );
});

function parseOrPlain(text: string): Block[] {
  try {
    return parseMarkdown(text);
  } catch {
    // An answer is outside text: whatever it contains, a failed parse must not
    // blank the sidebar, so the words show as plain text. The error is
    // neither shown nor logged (CONSTRAINTS §6: one expected fallback).
    return plainText(text);
  }
}

function renderBlocks(blocks: Block[]): ReactNode[] {
  return blocks.map((block, i) => <BlockView key={i} block={block} />);
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case "paragraph":
      return <p>{renderInline(block.content)}</p>;
    case "heading":
      return block.level === 3 ? (
        <h3>{renderInline(block.content)}</h3>
      ) : (
        <h4>{renderInline(block.content)}</h4>
      );
    case "list":
      return <ListView {...block} />;
    case "table":
      return <TableView {...block} />;
    case "code":
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
    case "plain":
      return <p className="md-plain">{block.text}</p>;
    case "rule":
      return <hr />;
  }
}

function ListView(props: {
  ordered: boolean;
  start: number;
  items: ListItem[];
}) {
  const items = props.items.map((item, i) => (
    <li key={i} value={item.value}>
      {renderInline(item.content)}
      {renderBlocks(item.children)}
    </li>
  ));
  if (!props.ordered) return <ul>{items}</ul>;
  return <ol start={props.start === 1 ? undefined : props.start}>{items}</ol>;
}

// The wrapper scrolls a wide table sideways inside the narrow sidebar. It can
// take focus so a keyboard user can scroll it.
function TableView(props: Extract<Block, { kind: "table" }>) {
  const cellClass = (column: number) =>
    [
      ALIGN_CLASS[props.align[column]],
      isCompactColumn(props, column) ? "md-nowrap" : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div className="md-table" role="region" aria-label="Table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {props.header.map((cell, column) => (
              <th key={column} scope="col" className={cellClass(column)}>
                {renderInline(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, column) => (
                <td key={column} className={cellClass(column)}>
                  {renderInline(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function isCompactColumn(
  table: Extract<Block, { kind: "table" }>,
  column: number,
): boolean {
  return [table.header, ...table.rows].every(
    (row) => inlineText(row[column]).length <= COMPACT_CELL_LENGTH,
  );
}

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, i) => <InlineView key={i} node={node} />);
}

function InlineView({ node }: { node: Inline }) {
  switch (node.kind) {
    case "text":
      return node.text;
    case "strong":
      return <strong>{renderInline(node.children)}</strong>;
    case "em":
      return <em>{renderInline(node.children)}</em>;
    case "code":
      return <code>{node.text}</code>;
    case "break":
      return <br />;
    case "link":
      return node.external ? (
        <OutsideLinkView {...node} />
      ) : (
        <InAppLinkView {...node} />
      );
  }
}

// Fails closed: with no `canOpen`, or when it refuses this path, the person
// cannot open the screen, so the words show without a link.
function InAppLinkView(props: InAppLink) {
  const { onNavigate, canOpen } = useContext(LinkRulesContext);
  const children = renderInline(props.children);
  if (!mayOpen(canOpen, props.href)) return <>{children}</>;
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (!onNavigate || isModifiedClick(event)) return;
    event.preventDefault();
    onNavigate(props.href);
  }
  return (
    <a href={props.href} onClick={follow}>
      {children}
    </a>
  );
}

// `canOpen` is the caller's check. One that throws must not take the whole
// answer down, and a person who cannot be shown to be allowed must not get a
// link, so a throw counts as "no", and so does any answer but true (a Promise
// from an async check is truthy and is not a yes).
function mayOpen(canOpen: LinkRules["canOpen"], path: string): boolean {
  try {
    return canOpen?.(path) === true;
  } catch {
    return false;
  }
}

// The host follows the words, so the reader sees where the link goes before
// following it; the same words are said to a screen reader.
function OutsideLinkView(props: OutsideLink) {
  const showHost = !repeatsAddress(props);
  return (
    <a href={props.href} target="_blank" rel="noopener noreferrer">
      {renderInline(props.children)}
      {showHost ? <span className="md-host">{` (${props.host})`}</span> : null}
      <span className="sr-only">, opens in a new tab</span>
    </a>
  );
}

// A label that already is the host or the address would say it twice.
function repeatsAddress(link: OutsideLink): boolean {
  const shown = inlineText(link.children).trim().toLowerCase();
  const href = link.href.toLowerCase();
  return [link.host, href, href.replace(/\/$/, "")].includes(shown);
}

// A modified or middle click keeps the browser's own meaning: a new tab.
function isModifiedClick(event: MouseEvent) {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

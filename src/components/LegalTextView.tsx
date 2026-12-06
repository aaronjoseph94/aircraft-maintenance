/**
 * Responsibility: Reads a privacy notice or terms of use, before and after
 *   sign-in, and links the published ones from the signed-out screens.
 * Layer: UI. React components; the rules and the parser are src/domain's.
 * Dependencies: react, @phosphor-icons/react, src/data/store, src/domain
 *   (legalTemplates, legalTexts, organization), ./design, ./installBranding,
 *   src/styles/screens/legal.css.
 *
 * The texts are the customer's, and untrusted: they render as React text
 * nodes only, and only the parser's https: and mailto: links become links.
 * No copy is kept, so a reader offline is asked to connect rather than shown
 * a version that may since have changed.
 */
import { Info, WarningCircle, WifiSlash } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useWorkspace } from "../data/store";
import { errorReportsSection } from "../domain/legalTemplates";
import {
  LEGAL_KINDS,
  LEGAL_PATHS,
  LEGAL_TITLES,
  parseLegalText,
  type LegalBlock,
  type LegalInline,
  type LegalKind,
  type PublishedLegalText,
} from "../domain/legalTexts";
import { organizationOf } from "../domain/organization";
import { NoticeBar, PageHeader } from "./design";
import { useInstallAppName } from "./installBranding";
import "../styles/screens/legal.css";

const CONNECT = "Connect to the internet to read the current version.";
const LOADING = "Loading the current version…";
const DEMO_NOTICE = "Demo: an install's administrator publishes its own.";
const DRAFT_LABEL = "Draft wording, pending legal review";
const NOT_LOADED = "The current version could not be loaded.";
const LINK_REL = "noopener noreferrer";

/**
 * One legal text as its readers see it. The privacy notice is always
 * followed by the fixed error-report section, published or not.
 *
 * @param props.kind - Which text.
 * @param props.text - The published text; null when none is, undefined
 *   while it loads.
 * @param props.organizationName - Who publishes it, for the not-published
 *   sentence and the error-report section.
 * @param props.online - Offline, the reader is asked to connect.
 * @param props.demo - The demo's shipped draft, labelled as the demo's and
 *   readable offline.
 * @param props.failure - Set once loading failed: the page says so and offers
 *   Try again, never "not published", which could be false.
 * @param props.headingLevel - The title's heading level: 1 on its own page,
 *   3 inside a dialog titled at level 2. The text's headings sit below it.
 * @param props.titled - False when the page's own header already names the
 *   text, so the article starts at the notice or the text; the headings keep
 *   the levels they would have under the title. Defaults to true.
 */
export function LegalTextView(props: {
  kind: LegalKind;
  text: PublishedLegalText | null | undefined;
  organizationName: string;
  online: boolean;
  demo?: boolean;
  failure?: { retry(): void };
  headingLevel?: 1 | 3;
  titled?: boolean;
}) {
  const level = props.headingLevel ?? 1;
  return (
    <article className="legal-text">
      {props.titled !== false && (
        <Heading level={level}>{LEGAL_TITLES[props.kind]}</Heading>
      )}
      {props.demo && <NoticeBar icon={Info}>{DEMO_NOTICE}</NoticeBar>}
      <LegalBody {...props} />
      {props.kind === "privacyNotice" && (
        <ErrorReports
          customerName={props.organizationName}
          titleLevel={level}
        />
      )}
    </article>
  );
}

/**
 * How a published version is named on its page and on About these records.
 *
 * @param stamp - The version and when it was published.
 * @returns For example "Version 2 · published Feb 4, 2026" in US English;
 *   the date follows the device's locale.
 */
export function publishedLine(stamp: { version: number; savedAt: number }) {
  const day = new Date(stamp.savedAt).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return `Version ${stamp.version} · published ${day}`;
}

/**
 * Links each published legal text under sign-in and setup.
 *
 * @param props.published - Whether each text is published.
 * @returns Nothing when neither is.
 */
export function LegalFootnoteLinks(props: {
  published: Record<LegalKind, boolean>;
}) {
  const kinds = LEGAL_KINDS.filter((kind) => props.published[kind]);
  if (!kinds.length) return null;
  return (
    <p className="welcome-footnote legal-links">
      {kinds.map((kind) => (
        <a key={kind} href={LEGAL_PATHS[kind]} className="legal-link">
          {LEGAL_TITLES[kind]}
        </a>
      ))}
    </p>
  );
}

/**
 * The /privacy or /terms page inside the app, open to every view: a page
 * header, then the text on a card. It loads the current text while
 * connected, and the demo's at any time.
 *
 * @param props.kind - Which text.
 */
export function LegalPage({ kind }: { kind: LegalKind }) {
  const { online, connected, demo } = useWorkspace();
  const snapshot = useWorkspace((s) => s.snapshot);
  const appName = useInstallAppName();
  const live = online && connected;
  const load = useLegalText(kind, demo || live);
  return (
    <div className="legal-page">
      <PageHeader eyebrow="HELP" title={LEGAL_TITLES[kind]} />
      <div className="panel">
        <LegalTextView
          kind={kind}
          text={load.text}
          organizationName={
            (snapshot && organizationOf(snapshot)?.name) || appName
          }
          online={live}
          demo={demo}
          failure={load.failure}
          titled={false}
        />
      </div>
    </div>
  );
}

// Loads again on Try again and on each reconnect.
function useLegalText(kind: LegalKind, reachable: boolean) {
  const backend = useWorkspace((s) => s.backend);
  const [round, setRound] = useState(0);
  const [load, setLoad] = useState<{
    text?: PublishedLegalText | null;
    failure?: { retry(): void };
  }>({});
  useEffect(() => {
    if (!backend || !reachable) return;
    let active = true;
    const retry = () => {
      setLoad({});
      setRound((r) => r + 1);
    };
    backend.legalText(kind).then(
      (text) => active && setLoad({ text }),
      () => active && setLoad({ failure: { retry } }),
    );
    return () => {
      active = false;
    };
  }, [backend, kind, reachable, round]);
  return load;
}

function LegalBody(props: Parameters<typeof LegalTextView>[0]) {
  const { kind, text } = props;
  if (!props.online && !props.demo)
    return <NoticeBar icon={WifiSlash}>{CONNECT}</NoticeBar>;
  if (props.failure) return <LoadFailed retry={props.failure.retry} />;
  if (text === undefined) return <p role="status">{LOADING}</p>;
  if (text === null)
    return (
      <p>
        {props.organizationName} has not published its{" "}
        {LEGAL_TITLES[kind].toLowerCase()} yet.
      </p>
    );
  return (
    <>
      {text.version > 0 && <p className="legal-stamp">{publishedLine(text)}</p>}
      <LegalBlocks
        blocks={parseLegalText(text.text)}
        titleLevel={props.headingLevel ?? 1}
      />
    </>
  );
}

function LoadFailed({ retry }: { retry(): void }) {
  return (
    <div role="alert">
      <p>{NOT_LOADED}</p>
      <button className="button" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

// The section is a sibling of the notice's own sections, so its heading
// takes their level rather than the "##" it is written with.
function ErrorReports(props: { customerName: string; titleLevel: number }) {
  const { customerName } = props;
  const appName = useInstallAppName();
  const section = errorReportsSection({ appName, customerName });
  const blocks = section.blocks.map((block) =>
    block.type === "heading" ? { ...block, level: 1 as const } : block,
  );
  return (
    <section className="legal-error-reports">
      {section.draft && (
        <NoticeBar tone="warn" icon={WarningCircle}>
          {DRAFT_LABEL}
        </NoticeBar>
      )}
      <LegalBlocks blocks={blocks} titleLevel={props.titleLevel} />
    </section>
  );
}

// The text's "#" and "##" headings sit one and two levels below the title.
function LegalBlocks(props: { blocks: LegalBlock[]; titleLevel: number }) {
  return props.blocks.map((block, n) => {
    if (block.type === "heading")
      return (
        <Heading key={n} level={props.titleLevel + block.level}>
          {block.text}
        </Heading>
      );
    if (block.type === "paragraph")
      return <p key={n}>{block.parts.map(renderInline)}</p>;
    return (
      <ul key={n}>
        {block.items.map((item, i) => (
          <li key={i}>{item.map(renderInline)}</li>
        ))}
      </ul>
    );
  });
}

// A web page opens in a new tab, so the reader keeps their place here; a
// mailto: address opens the mail app and needs no tab.
function renderInline(part: LegalInline, n: number) {
  if (part.type === "text") return part.text;
  const newTab = part.href.startsWith("https:") ? "_blank" : undefined;
  return (
    <a
      key={n}
      href={part.href}
      className="legal-link"
      rel={LINK_REL}
      target={newTab}
    >
      {part.text}
    </a>
  );
}

const HEADING_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

function Heading(props: { level: number; children: string }) {
  const Tag = HEADING_TAGS[props.level - 1];
  return <Tag>{props.children}</Tag>;
}

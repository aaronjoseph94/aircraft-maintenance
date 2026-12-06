/**
 * Responsibility: Pins how a privacy notice or terms of use reads: the
 *   not-published sentence, plain-text rendering with safe links only, the
 *   error-report section, the offline and demo notices, the footnote links
 *   and the in-app page's loading rules.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/LegalTextView.tsx, react-dom/server,
 *   src/domain (legalTemplates, legalTexts).
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PRIVACY_TEMPLATE } from "../domain/legalTemplates";
import type { LegalKind, PublishedLegalText } from "../domain/legalTexts";
import { LegalFootnoteLinks, LegalPage, LegalTextView } from "./LegalTextView";

const workspace = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: Record<string, unknown>) => unknown) =>
    select ? select(workspace.state) : workspace.state,
}));

const DRAFT_LABEL = "Draft wording, pending legal review";
const CONNECT = "Connect to the internet to read the current version.";
// As static markup escapes it.
const DEMO_NOTICE = "Demo: an install&#x27;s administrator publishes its own.";
const PUBLISHED: PublishedLegalText = {
  version: 2,
  text: "# Our terms\n\nUse the records with care.",
  savedAt: Date.UTC(2026, 1, 4, 12),
};

function view(props: {
  kind?: LegalKind;
  text: PublishedLegalText | null | undefined;
  online?: boolean;
  demo?: boolean;
  failure?: { retry(): void };
  titled?: boolean;
}) {
  return renderToStaticMarkup(
    createElement(LegalTextView, {
      kind: props.kind ?? "termsOfUse",
      text: props.text,
      organizationName: "Skyline",
      online: props.online ?? true,
      demo: props.demo,
      failure: props.failure,
      titled: props.titled,
    }),
  );
}

function published(text: string): PublishedLegalText {
  return { ...PUBLISHED, text };
}

describe("LegalTextView", () => {
  it("shows the not-published sentence and never template text for a text never published", () => {
    const html = view({ kind: "privacyNotice", text: null });
    expect(html).toContain("Skyline has not published its privacy notice yet.");
    expect(html).not.toContain("[[");
    expect(view({ text: null })).toContain(
      "Skyline has not published its terms of use yet.",
    );
  });

  it("titles the page and gives the version and date of a published text", () => {
    const html = view({ text: PUBLISHED });
    expect(html).toContain("<h1>Terms of use</h1>");
    expect(html).toMatch(/Version 2 · published [^<]*2026/);
    expect(html).toContain("<h2>Our terms</h2>");
    expect(html).toContain("Use the records with care.");
  });

  it("sets the title and the text's headings below a dialog's title on request", () => {
    const html = renderToStaticMarkup(
      createElement(LegalTextView, {
        kind: "privacyNotice",
        text: published("# Our notice\n\n## Contacts\n\nWrite to us."),
        organizationName: "Skyline",
        online: true,
        headingLevel: 3,
      }),
    );
    expect(html).toMatch(
      /<h3>Privacy notice<\/h3>.*<h4>Our notice<\/h4>.*<h5>Contacts<\/h5>.*<h4>Error reports<\/h4>/s,
    );
    expect(html).not.toMatch(/<h[12]>/);
  });

  it("leaves the title to the page's header when titled is false", () => {
    const html = view({ text: PUBLISHED, titled: false });
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("Terms of use");
    expect(html).toContain("<h2>Our terms</h2>");
  });

  it("renders stored HTML and javascript: links as text, never as markup", () => {
    const html = view({
      text: published(
        '<script>alert(1)</script> <a href="https://x.example">x</a> javascript:alert(1)',
      ),
    });
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script");
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toMatch(/<a href="https:\/\/x\.example">x<\/a>/);
  });

  it("links https: and mailto: addresses with rel=noopener noreferrer", () => {
    const html = view({
      text: published(
        "Write to mailto:help@skyline.example or https://skyline.example.",
      ),
    });
    expect(html).toContain(
      '<a href="mailto:help@skyline.example" class="legal-link" rel="noopener noreferrer">mailto:help@skyline.example</a>',
    );
    expect(html).toContain(
      '<a href="https://skyline.example" class="legal-link" rel="noopener noreferrer" target="_blank">https://skyline.example</a>.',
    );
  });

  it("follows the privacy notice with the error-report section, labelled draft while not approved", () => {
    const html = view({ kind: "privacyNotice", text: PUBLISHED });
    expect(html.indexOf("Use the records with care.")).toBeLessThan(
      html.indexOf("Error reports"),
    );
    expect(html).toContain(DRAFT_LABEL);
    expect(html).toContain("supplies and maintains the software for Skyline");
    // A sibling of the notice's own sections, never one of their parts.
    expect(html).toContain("<h2>Error reports</h2>");
  });

  it("follows an unpublished privacy notice with the error-report section too", () => {
    const html = view({ kind: "privacyNotice", text: null });
    expect(html).toContain("Error reports");
    expect(html).toContain(DRAFT_LABEL);
  });

  it("leaves the error-report section off the terms of use", () => {
    expect(view({ text: PUBLISHED })).not.toContain("Error reports");
  });

  it("asks for a connection offline instead of showing an old copy", () => {
    const html = view({ text: PUBLISHED, online: false });
    expect(html).toContain(CONNECT);
    expect(html).not.toContain("Use the records with care.");
    expect(view({ text: null, online: false })).not.toContain(
      "has not published",
    );
  });

  it("says a failed load could not be read, with Try again, and never not published", () => {
    const html = view({ text: undefined, failure: { retry: vi.fn() } });
    expect(html).toContain("The current version could not be loaded.");
    expect(html).toMatch(/<button[^>]*>Try again<\/button>/);
    expect(html).not.toContain("Loading the current version…");
    expect(html).not.toContain("has not published");
  });

  it("says it is loading while the answer is on its way", () => {
    const html = view({ text: undefined });
    expect(html).toContain("Loading the current version…");
    expect(html).not.toContain("has not published");
  });

  it("labels the demo's template as the demo's, offline too", () => {
    const text = { version: 0, text: PRIVACY_TEMPLATE, savedAt: 0 };
    const html = view({
      kind: "privacyNotice",
      text,
      demo: true,
      online: false,
    });
    expect(html.indexOf(DEMO_NOTICE)).toBeGreaterThan(-1);
    expect(html.indexOf(DEMO_NOTICE)).toBeLessThan(html.indexOf("[[DRAFT"));
    expect(html).not.toContain("Version 0");
    expect(view({ text: PUBLISHED })).not.toContain(DEMO_NOTICE);
  });

  it("sets the demo, offline and draft notices on notice bars, the draft one as a warning", () => {
    const demo = view({ text: PUBLISHED, demo: true });
    expect(demo).toMatch(/class="ds-notice ds-tone-blue"[^>]*>.*Demo: an/s);
    const offline = view({ text: PUBLISHED, online: false });
    expect(offline).toMatch(
      /class="ds-notice ds-tone-blue"[^>]*>.*Connect to/s,
    );
    const draft = view({ kind: "privacyNotice", text: PUBLISHED });
    expect(draft).toMatch(
      /class="ds-notice ds-tone-warn"[^>]*>.*Draft wording/s,
    );
    expect(demo + offline + draft).not.toContain('class="callout"');
  });
});

describe("LegalFootnoteLinks", () => {
  function links(privacyNotice: boolean, termsOfUse: boolean) {
    return renderToStaticMarkup(
      createElement(LegalFootnoteLinks, {
        published: { privacyNotice, termsOfUse },
      }),
    );
  }

  it("links only the published documents, and nothing when neither is", () => {
    expect(links(false, false)).toBe("");
    const privacy = links(true, false);
    expect(privacy).toContain(
      '<a href="/privacy" class="legal-link">Privacy notice</a>',
    );
    expect(privacy).not.toContain("/terms");
    const both = links(true, true);
    expect(both).toContain(">Privacy notice</a>");
    expect(both).toContain(
      '<a href="/terms" class="legal-link">Terms of use</a>',
    );
  });
});

describe("LegalPage", () => {
  function page(state: Record<string, unknown>) {
    workspace.state = {
      backend: { legalText: vi.fn() },
      online: true,
      connected: true,
      demo: false,
      snapshot: null,
      ...state,
    };
    return renderToStaticMarkup(
      createElement(LegalPage, { kind: "termsOfUse" }),
    );
  }

  it("asks for a connection offline", () => {
    expect(page({ online: false })).toContain(CONNECT);
    expect(page({ connected: false })).toContain(CONNECT);
  });

  it("reads the demo's text offline, under its notice", () => {
    const html = page({ demo: true, online: false, connected: false });
    expect(html).not.toContain(CONNECT);
    expect(html).toContain(DEMO_NOTICE);
  });

  it("names the text once, in a page header above the text's card", () => {
    const html = page({ demo: true });
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toMatch(
      /ds-page-header.*<p class="eyebrow">HELP<\/p><h1>Terms of use<\/h1>.*class="panel"><article class="legal-text">/s,
    );
  });
});

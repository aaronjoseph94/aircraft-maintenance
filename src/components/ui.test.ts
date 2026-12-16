/**
 * Responsibility: Pins the markup, labelling, link and form-value rules of the
 *   shared UI building blocks (a form's submit button style and accessible
 *   name included), the blob and blank-CSV downloads, and that
 *   they show errors as src/data does.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/ui.tsx, react-dom/server, src/data/errors.ts.
 */
// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText as dataErrorText } from "../data/errors";
import {
  AsyncForm,
  DeleteFileButton,
  Empty,
  Field,
  Modal,
  PageTitle,
  download,
  downloadBlankCsv,
  errorText,
  safeHref,
  submitNameFits,
  value,
} from "./ui";

const render = (element: ReactElement) => renderToStaticMarkup(element);
const save = async () => {};

describe("Modal", () => {
  it("adds its class after modal and opens wide on request", () => {
    const html = render(
      h(Modal, {
        title: "Edit",
        onClose: () => {},
        wide: true,
        className: "x",
        children: "body",
      }),
    );
    expect(html).toContain('<dialog class="ds-dialog wide modal x"');
    expect(
      render(h(Modal, { title: "Edit", onClose: () => {}, children: "body" })),
    ).toContain('<dialog class="ds-dialog modal"');
  });

  it("renders nothing when open is false, and a dialog when it is left out", () => {
    const modal = (open?: boolean) =>
      render(
        h(Modal, { title: "Edit", onClose: () => {}, open, children: "x" }),
      );
    expect(modal(false)).toBe("");
    expect(modal(true)).toContain("<dialog");
    expect(modal(undefined)).toContain("<dialog");
  });
});

describe("DeleteFileButton", () => {
  it("names the file in its accessible name", () => {
    expect(
      render(h(DeleteFileButton, { name: "photo.jpg", onDelete: save })),
    ).toBe(
      '<button type="button" class="text-button" aria-label="Delete photo.jpg">Delete</button>',
    );
  });

  it("can be disabled", () => {
    expect(
      render(
        h(DeleteFileButton, { name: "a", onDelete: save, disabled: true }),
      ),
    ).toContain('disabled=""');
  });
});

describe("AsyncForm", () => {
  it("defaults the submit label to Save and has no Close button without onClose", () => {
    expect(render(h(AsyncForm, { onSubmit: save, children: "fields" }))).toBe(
      '<form><fieldset>fields</fieldset><div class="form-footer"><button class="button primary"> Save</button></div></form>',
    );
  });

  it("disables the fields and submit button but not Close when disabled", () => {
    const html = render(
      h(AsyncForm, {
        onSubmit: save,
        onClose: () => {},
        submitLabel: "Send",
        disabled: true,
        children: "fields",
      }),
    );
    expect(html).toContain('<fieldset disabled="">fields</fieldset>');
    expect(html).toContain(
      '<button class="button primary" disabled=""> Send</button>',
    );
    expect(html).toContain(
      '<button type="button" class="button">Close</button>',
    );
  });
});

describe("AsyncForm's submit button", () => {
  const button = (props: object) =>
    render(h(AsyncForm, { onSubmit: save, children: "x", ...props })).match(
      /<button[^>]*>/,
    )![0];

  it("is the primary action unless the form is secondary", () => {
    expect(button({})).toBe('<button class="button primary">');
    expect(button({ secondarySubmit: true })).toBe('<button class="button">');
  });

  it("keeps a secondary submit disabled when the form is disabled (offline)", () => {
    expect(button({ secondarySubmit: true, disabled: true })).toBe(
      '<button class="button" disabled="">',
    );
    expect(button({ disabled: true })).toBe(
      '<button class="button primary" disabled="">',
    );
  });

  it("takes its accessible name from submitName and keeps the visible label", () => {
    const html = render(
      h(AsyncForm, {
        onSubmit: save,
        submitName: "Save limits",
        children: "x",
      }),
    );
    expect(html).toContain(
      '<button class="button primary" aria-label="Save limits">',
    );
    expect(html).toContain("> Save</button>");
    expect(button({})).not.toContain("aria-label");
  });

  it("ignores a name that does not start with the label", () => {
    const html = (submitName: string) =>
      render(
        h(AsyncForm, {
          onSubmit: save,
          submitLabel: "Send",
          submitName,
          children: "x",
        }),
      );
    expect(html("Limits send")).not.toContain("aria-label");
    expect(html("Send a test")).toContain('aria-label="Send a test"');
  });
});

describe("submitNameFits", () => {
  it.each([
    ["Save", "Save", true],
    ["Save", "Save limits", true],
    ["Save", "save engine summary", true],
    ["Save", "Save, then close", true],
    ["Save", "Limits save", false],
    ["Save", "Quit save", false],
    ["Save", "Saved", false],
    ["Save", "Sav", false],
    ["Save", "", false],
    ["", "Save", false],
  ])("label %j, name %j: %s", (label, name, fits) => {
    expect(submitNameFits(label, name)).toBe(fits);
  });
});

describe("every submitName in src", () => {
  const uses = submitNameUsesInSrc();

  it("is found beside its label, so this check cannot pass by finding nothing", () => {
    expect(uses.map((u) => u.name)).toEqual(
      expect.arrayContaining(["Save engine summary", "Save limits"]),
    );
  });

  it("is a string literal beside a literal label, so it can be compared", () => {
    expect(uses.flatMap((u) => u.problems)).toEqual([]);
  });

  it.each(uses.map((u) => [`${u.file}: ${u.name}`, u] as const))(
    "%s starts with its visible label",
    (_, use) => {
      expect(submitNameFits(use.label, use.name)).toBe(true);
    },
  );
});

describe("the submitName scan", () => {
  const scan = (tag: string) => submitNameUsesIn(`<AsyncForm ${tag}>`, "f.tsx");

  it("reads a literal name beside a literal label, or the default", () => {
    expect(scan('submitLabel="Send" submitName="Send a test"')).toMatchObject([
      { name: "Send a test", label: "Send", problems: [] },
    ]);
    expect(scan('submitName="Save limits"')).toMatchObject([
      { name: "Save limits", label: "Save", problems: [] },
    ]);
  });

  it("fails a submitName that is an expression", () => {
    const [use] = scan('submitName={"Register a new aircraft"}');
    expect(use.problems).toEqual(["f.tsx: submitName is not a string literal"]);
  });

  it("fails a literal submitName beside a submitLabel expression", () => {
    const [use] = scan(
      'submitLabel={initial ? "Save aircraft" : "Add aircraft"} submitName="Save aircraft and close"',
    );
    expect(use.problems).toEqual([
      "f.tsx: submitName sits beside a submitLabel that is not a string literal",
    ]);
  });

  it("ignores a form with no submitName, and reads the tag past an arrow", () => {
    expect(scan("submitLabel={x}")).toEqual([]);
    expect(scan('onSubmit={(d) => go(d)} submitName="Save a"')).toMatchObject([
      { name: "Save a" },
    ]);
  });
});

describe("Field", () => {
  it("hides the group from sight but names it for screen readers", () => {
    expect(
      render(
        h(Field, { label: "City", group: "Ship to", children: h("input") }),
      ),
    ).toContain('<span class="sr-only">Ship to — </span>City</label>');
  });

  it("ties a single element child to its label and hint", () => {
    const html = render(
      h(Field, { label: "Serial", hint: "As stamped", children: h("input") }),
    );
    const id = /<label for="([^"]+)">Serial<\/label>/.exec(html)?.[1];
    expect(html).toContain(`<input id="${id}" aria-describedby="${id}-hint"/>`);
    expect(html).toContain(`<small id="${id}-hint">As stamped</small>`);
  });

  it("links a component child only through the props it forwards", () => {
    type Linked = { id?: string; "aria-describedby"?: string };
    const Forwarding = (props: Linked) => h("select", props);
    const Dropping = () => h("select");
    const field = (child: ReactElement) =>
      render(h(Field, { label: "Unit", hint: "Pick one", children: child }));
    const linked = field(h(Forwarding));
    const id = /<label for="([^"]+)">Unit<\/label>/.exec(linked)?.[1];
    expect(linked).toContain(
      `<select id="${id}" aria-describedby="${id}-hint"></select>`,
    );
    expect(field(h(Dropping))).toContain("</label><select></select>");
  });

  it("renders any other child as is", () => {
    expect(render(h(Field, { label: "Serial", children: "text" }))).toMatch(
      /<\/label>text<\/div>$/,
    );
  });
});

describe("Empty and PageTitle", () => {
  it("puts the empty state's title over its paragraph", () => {
    expect(render(h(Empty, { title: "No files", children: "Add one." }))).toBe(
      '<div class="empty"><h3>No files</h3><p>Add one.</p></div>',
    );
  });

  it("draws the page title as a PageHeader with the action in its actions area", () => {
    const html = render(
      h(PageTitle, {
        eyebrow: "Shop",
        title: "Vendors",
        description: "All vendors",
        action: h("button", null, "New"),
      }),
    );
    expect(html).toContain('<header class="ds-page-header page-title">');
    expect(html).toContain(
      '<div class="ds-page-actions"><button>New</button></div>',
    );
  });
});

describe("safeHref", () => {
  it.each([
    "http://example.com/a",
    "https://example.com/b?c=d",
    "HTTPS://EXAMPLE.COM",
  ])("passes %s through unchanged", (url) => {
    expect(safeHref(url)).toBe(url);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "ftp://example.com",
    "/relative",
    "",
    null,
    undefined,
  ])("refuses %j", (url) => {
    expect(safeHref(url)).toBeUndefined();
  });
});

describe("value", () => {
  it("trims the field and reads a missing one as empty", () => {
    const data = new FormData();
    data.set("serial", "  SN-1 ");
    expect(value(data, "serial")).toBe("SN-1");
    expect(value(data, "missing")).toBe("");
  });
});

describe("download and downloadBlankCsv", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("saves the byte-order mark and quoted header row, ending in CRLF", async () => {
    const link = { href: "", download: "", click: vi.fn() };
    vi.stubGlobal("document", { createElement: () => link });
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:csv";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    downloadBlankCsv("template.csv", ["kind", "interval_hours", 'say "hi"']);
    expect(link).toMatchObject({ href: "blob:csv", download: "template.csv" });
    expect(link.click).toHaveBeenCalledOnce();
    expect(blobs[0].type).toBe("text/csv");
    expect(new Uint8Array(await blobs[0].arrayBuffer())).toEqual(
      new TextEncoder().encode(
        '\uFEFF"kind","interval_hours","say ""hi"""\r\n',
      ),
    );
    downloadBlankCsv("utf8.csv", ["kind"], "text/csv;charset=utf-8");
    expect(blobs[1].type).toBe("text/csv;charset=utf-8");
  });

  it("saves a blob's bytes unchanged, under the type it is given", async () => {
    const link = { href: "", download: "", click: vi.fn() };
    vi.stubGlobal("document", { createElement: () => link });
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:file";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const bytes = new Uint8Array([0, 0xff, 0xfe, 0x80]);
    download("a.fmd", new Blob([bytes]), "application/octet-stream");
    expect(link).toMatchObject({ href: "blob:file", download: "a.fmd" });
    expect(blobs[0].type).toBe("application/octet-stream");
    expect(new Uint8Array(await blobs[0].arrayBuffer())).toEqual(bytes);
  });
});

describe("errorText", () => {
  it("is the data layer's helper, so screens and the Sync center agree", () => {
    expect(errorText).toBe(dataErrorText);
  });
});

const SRC = join(import.meta.dirname, "..");
const DEFAULT_SUBMIT_LABEL = "Save";

type SubmitNameUse = {
  file: string;
  name: string;
  label: string;
  problems: string[];
};

function submitNameUsesInSrc(): SubmitNameUse[] {
  return sourceFiles(SRC).flatMap((file) =>
    submitNameUsesIn(readFileSync(file, "utf8"), file),
  );
}

// Each AsyncForm in the text that sets submitName, with the label it shows.
// The opening tag is read to its closing ">" outside braces and quotes,
// because an arrow function in a prop holds a ">" of its own. A name or a
// label that is not a string literal cannot be compared, so it is a problem
// the scan reports, not a form it skips.
function submitNameUsesIn(text: string, file: string): SubmitNameUse[] {
  return openingTags(text, "<AsyncForm").flatMap((tag) => {
    if (!/\bsubmitName=/.test(tag)) return [];
    const name = /\bsubmitName="([^"]*)"/.exec(tag)?.[1];
    const hasLabel = /\bsubmitLabel=/.test(tag);
    const label = /\bsubmitLabel="([^"]*)"/.exec(tag)?.[1];
    const problems: string[] = [];
    if (name === undefined)
      problems.push(`${file}: submitName is not a string literal`);
    else if (hasLabel && label === undefined)
      problems.push(
        `${file}: submitName sits beside a submitLabel that is not a string literal`,
      );
    return [
      {
        file,
        name: name ?? "",
        label: label ?? DEFAULT_SUBMIT_LABEL,
        problems,
      },
    ];
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx$/.test(entry.name) && !/\.test\./.test(entry.name)
      ? [path]
      : [];
  });
}

function openingTags(text: string, start: string): string[] {
  const tags: string[] = [];
  for (let at = text.indexOf(start); at >= 0; at = text.indexOf(start, at + 1))
    tags.push(text.slice(at, tagEnd(text, at + start.length)));
  return tags;
}

function tagEnd(text: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) quote = c === quote ? "" : quote;
    else if (c === '"') quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return i;
  }
  return text.length;
}

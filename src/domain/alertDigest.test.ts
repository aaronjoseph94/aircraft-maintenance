/**
 * Responsibility: Pins how the alert digest groups, flattens and limits its
 *   alerts, and the urgent email and push message. Escaping and links are
 *   pinned in alerts.test.ts, the backup warning in offsiteBackups.test.ts;
 *   and pins the organization's heading line on every alert email.
 * Layer: Test. Vitest over pure domain functions.
 * Dependencies: src/domain/alertDigest.ts, alerts.ts (types),
 *   productIdentity.ts.
 */
import { expect, it } from "vitest";
import {
  backupWarningEmail,
  DIGEST_LIMIT,
  digestEmail,
  shareReachedEmail,
  URGENT_LIMIT,
  urgentEmail,
  urgentPushPayload,
} from "./alertDigest";
import type { Alert } from "./alerts";
import { PRODUCT_NAME } from "./productIdentity";

const JUDGED = { date: "2026-12-01", zone: "America/Chicago" };

const alert = (key: string, severity: Alert["severity"]): Alert => ({
  key,
  kind: "inspection-overdue",
  severity,
  title: `Title ${key}`,
  detail: `Detail ${key}`,
  entityUuid: key,
  link: "/inspections",
});

it("groups alerts action required, coming due, then for review, leaving out empty groups", () => {
  const email = digestEmail(
    [alert("a", "info"), alert("b", "danger"), alert("c", "info")],
    { programName: "Ops", judged: JUDGED },
  );
  expect(email.text).toBe(
    [
      "Ops maintenance alerts",
      "",
      "ACTION REQUIRED",
      "- Title b\n  Detail b",
      "",
      "FOR REVIEW",
      "- Title a\n  Detail a",
      "- Title c\n  Detail c",
      "",
      "Due dates judged on 1 Dec 2026, Central Time (America/Chicago).",
      "Turn these emails off under My certifications in the app.",
    ].join("\n"),
  );
  expect(email.html.indexOf("<h3>Action required</h3>")).toBeLessThan(
    email.html.indexOf("<h3>For review</h3>"),
  );
  expect(email.html).not.toContain("Coming due");
});

it("ends the HTML with the date and zone due dates were judged in, before the opt-out", () => {
  const { html } = digestEmail([alert("a", "info")], {
    programName: "Ops",
    judged: { date: "2026-09-07", zone: "UTC" },
  });
  expect(html).toMatch(
    /<p>Due dates judged on 7 Sep 2026, Coordinated Universal Time \(UTC\)\.<\/p><p>Turn these emails off under My certifications in the app\.<\/p>$/,
  );
});

it("keeps each alert to one line of title and one of detail in the text", () => {
  const multiline = {
    ...alert("a", "warning"),
    title: "First\r\nsecond",
    detail: " Detail\nmore ",
  };
  const email = digestEmail([multiline], {
    programName: "Ops",
    judged: JUDGED,
  });
  expect(email.text).toContain("- First second\n  Detail more\n");
});

it("shows the first DIGEST_LIMIT alerts", () => {
  const alerts = Array.from({ length: DIGEST_LIMIT + 1 }, (_, i) =>
    alert(String(i), "danger"),
  );
  const { shown } = digestEmail(alerts, {
    programName: "Ops",
    judged: JUDGED,
  });
  expect(shown.map((a) => a.key)).toEqual(
    alerts.slice(0, DIGEST_LIMIT).map((a) => a.key),
  );
});

it("lists urgent alerts with their links, counts the rest, and escapes record text", () => {
  const hostile = {
    ...alert("x", "danger"),
    title: "Grounded <b>&</b>",
    detail: "Line one\r\nline two",
  };
  const email = urgentEmail([hostile], {
    programName: "Ops\nTeam",
    siteUrl: "https://app.example.test/",
  });
  expect(email.subject).toBe("Ops Team: 1 urgent alert");
  expect(email.text).toBe(
    [
      "Ops Team: 1 urgent alert",
      "",
      "- Grounded <b>&</b>\n  Line one line two\n  https://app.example.test/inspections",
      "",
      "Turn these emails off under Settings → My account in the app.",
    ].join("\n"),
  );
  expect(email.html).toContain(
    '<li><a href="https://app.example.test/inspections">Grounded &lt;b&gt;&amp;&lt;/b&gt;</a><br>Line one',
  );
  expect(email.html).not.toContain("<b>");
  const many = Array.from({ length: URGENT_LIMIT + 2 }, (_, i) =>
    alert(String(i), "danger"),
  );
  const capped = urgentEmail(many, { programName: "Ops" });
  expect(capped.subject).toBe(`Ops: ${URGENT_LIMIT + 2} urgent alerts`);
  expect(capped.shown).toHaveLength(URGENT_LIMIT);
  expect(capped.text).toContain("and 2 more in the app.");
  expect(capped.text).not.toContain("https://");
});

it("builds a push message of alert titles that opens the alerts screen", () => {
  const payload = urgentPushPayload(
    [alert("a", "danger"), { ...alert("b", "danger"), title: "Two\nlines" }],
    "Ops",
  );
  expect(payload).toEqual({
    title: "Ops: 2 urgent alerts",
    body: "Title a\nTwo lines",
    url: "/alerts",
    tag: "urgent:Ops",
  });
  const many = Array.from({ length: URGENT_LIMIT + 3 }, (_, i) =>
    alert(String(i), "danger"),
  );
  const capped = urgentPushPayload(many, "Ops");
  expect(capped.body.split("\n")).toHaveLength(URGENT_LIMIT + 1);
  expect(capped.body.endsWith("and 3 more")).toBe(true);
  const long = urgentPushPayload(
    [{ ...alert("l", "danger"), title: "x".repeat(500) }],
    "Ops",
  );
  expect(long.body).toHaveLength(400);
});

it("tags every push message of a program alike, whatever its count, so a newer card replaces the older", () => {
  const one = urgentPushPayload([alert("a", "danger")], "Ops", "program-1");
  const two = urgentPushPayload(
    [alert("a", "danger"), alert("b", "danger")],
    "Ops",
    "program-1",
  );
  expect(one.tag).toBe("urgent:program-1");
  expect(two.tag).toBe(one.tag);
  expect(
    urgentPushPayload([alert("a", "danger")], "Ops", "program-2").tag,
  ).not.toBe(one.tag);
});

// Each alert email, built for one organization name (or none).
const everyAlertEmail = (organizationName?: string) => {
  const alerts = [alert("a", "danger")];
  const siteUrl = "https://app.example.test/";
  return [
    digestEmail(alerts, {
      programName: "Ops",
      judged: JUDGED,
      organizationName,
    }),
    digestEmail(alerts, {
      programName: "Ops",
      judged: JUDGED,
      backupWarning: "No off-site backup for 30 hours.",
      organizationName,
    }),
    urgentEmail(alerts, { programName: "Ops", siteUrl, organizationName }),
    backupWarningEmail("No off-site backup for 30 hours.", {
      siteUrl,
      organizationName,
    }),
    shareReachedEmail("Ops", 30, {
      siteUrl,
      zone: "America/Chicago",
      organizationName,
    }),
  ];
};

it("opens every alert email with the organization's name when one is saved, and leaves subjects unchanged", () => {
  const named = everyAlertEmail("Skyline");
  const plain = everyAlertEmail();
  named.forEach((email, i) => {
    expect(email.text.startsWith("Skyline\n\n")).toBe(true);
    expect(email.html.startsWith("<p><strong>Skyline</strong></p>")).toBe(true);
    expect(email.subject).toBe(plain[i].subject);
    expect(email.text).toBe(`Skyline\n\n${plain[i].text}`);
    expect(email.html).toBe(`<p><strong>Skyline</strong></p>${plain[i].html}`);
  });
});

it("adds no heading line while the name is missing or blank", () => {
  const plain = everyAlertEmail();
  for (const blank of ["", "  ", "\r\n\t"])
    everyAlertEmail(blank).forEach((email, i) => {
      expect(email.text).toBe(plain[i].text);
      expect(email.html).toBe(plain[i].html);
    });
});

it("prints a name with markup and line breaks escaped, on one line", () => {
  for (const email of everyAlertEmail(
    "Sky<script>x</script>\r\nBcc: a@b\u2028c",
  )) {
    const heading = "Sky<script>x</script> Bcc: a@b c";
    expect(email.text.split("\n")[0]).toBe(heading);
    expect(email.html).toContain(
      "<p><strong>Sky&lt;script&gt;x&lt;/script&gt; Bcc: a@b c</strong></p>",
    );
    expect(email.html).not.toContain("<script>");
    expect(email.subject).not.toContain("Sky");
  }
});

it("names no alert email after the product", () => {
  for (const email of [...everyAlertEmail("Skyline"), ...everyAlertEmail()]) {
    expect(email.text.split("\n")[0]).not.toContain(PRODUCT_NAME);
    expect(email.html).not.toContain(PRODUCT_NAME);
    expect(email.subject).not.toContain(PRODUCT_NAME);
  }
});

it("drops bidi controls from the name, so the heading cannot reorder itself", () => {
  const bidi =
    "Sky\u202Aline\u202B\u202C\u202D\u202Eevil\u2066\u2067\u2068\u2069";
  for (const email of everyAlertEmail(bidi)) {
    expect(email.text.split("\n")[0]).toBe("Sky line evil");
    expect(email.html).toContain("<p><strong>Sky line evil</strong></p>");
    expect(email.text + email.html).not.toMatch(
      /[\u202A-\u202E\u2066-\u2069]/u,
    );
  }
});

// The heading uses the one shared hidden-character list, so the marks and
// invisible characters the old bidi-only rule let through become spaces too;
// the joiners that scripts and emoji need stay.
it("turns direction marks, zero-width and lone surrogate characters in the name into spaces", () => {
  const hidden = [
    "\u061C",
    "\u200B",
    "\u200E",
    "\u200F",
    "\u2060",
    "\uFEFF",
    "\uD800",
    "\uDC00",
  ];
  const joined = "\u0645\u200C\u06CC \u{1F469}\u200D\u2708";
  for (const mark of hidden)
    for (const email of everyAlertEmail(`Sky${mark}line ${joined}`)) {
      expect(email.text.split("\n")[0], mark).toBe(`Sky line ${joined}`);
      expect(email.html, mark).toContain(
        `<p><strong>Sky line ${joined}</strong></p>`,
      );
    }
});

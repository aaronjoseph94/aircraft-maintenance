/**
 * Responsibility: Pins the rules for an install's own Resend key and sender:
 *   the input refusals, the sender line, Resend's refusals in fixed words,
 *   and which mailer sends.
 * Layer: Test. Vitest over pure domain functions; never shipped.
 * Dependencies: src/domain/emailSettings.ts.
 */
import { describe, expect, it } from "vitest";
import {
  chooseMailer,
  describeEmailRefusal,
  EMAIL_KEY_UNREADABLE,
  EMAIL_REFUSALS,
  emailKeyUnreadable,
  emailSettingsInput,
  formatSender,
  senderAddressOf,
  type EmailRefusal,
  type EmailSettingsStatus,
} from "./emailSettings";

// Built at run time so no literal looks like a credential to a secret scanner.
const FAKE_KEY = "re_test_fake_" + "a".repeat(20);
const SEALED = "enc:v2:k1:fake:sealed";
const ROW = { key: SEALED, fromAddress: "alerts@example.com" };
const ENVIRONMENT = { apiKey: FAKE_KEY, from: "Ops <a@example.test>" };

const VALID = {
  apiKey: FAKE_KEY,
  fromAddress: "alerts@example.com",
  version: 0,
};

function issue(change: Partial<Record<keyof typeof VALID, unknown>>) {
  const result = emailSettingsInput.safeParse({ ...VALID, ...change });
  return result.success ? undefined : result.error.issues[0].message;
}

describe("emailSettingsInput", () => {
  it("accepts a Resend key and an address at the customer's own domain, and refuses resend.dev", () => {
    expect(emailSettingsInput.safeParse(VALID).success).toBe(true);
    expect(issue({ fromAddress: "alerts@resend.dev" })).toBe(
      "Use an address at your own verified domain.",
    );
    expect(issue({ fromAddress: "alerts@Resend.Dev" })).toBe(
      "Use an address at your own verified domain.",
    );
  });

  it("refuses a key that is not a Resend key, or too short or long, without quoting it", () => {
    const KEY_REFUSAL = "Enter a Resend API key. It starts with re_.";
    for (const apiKey of [
      "sk_live_abc",
      "re_" + "a".repeat(16),
      "re_" + "a".repeat(126),
      "re_has space_" + "a".repeat(10),
    ])
      expect(issue({ apiKey })).toBe(KEY_REFUSAL);
    expect(issue({ apiKey: "re_" + "a".repeat(17) })).toBeUndefined();
    expect(issue({ apiKey: "re_" + "a".repeat(125) })).toBeUndefined();
  });

  it("refuses a sender that is not an email address of 254 characters or fewer", () => {
    const ADDRESS_REFUSAL = "Enter the sender's email address.";
    expect(issue({ fromAddress: "not an address" })).toBe(ADDRESS_REFUSAL);
    const address = (last: number) =>
      `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(last)}.com`;
    expect(address(57)).toHaveLength(254);
    expect(issue({ fromAddress: address(57) })).toBeUndefined();
    expect(issue({ fromAddress: address(58) })).toBe(ADDRESS_REFUSAL);
  });

  it("refuses a negative or fractional version", () => {
    expect(issue({ version: -1 })).toBeDefined();
    expect(issue({ version: 1.5 })).toBeDefined();
  });
});

describe("formatSender", () => {
  it("strips CR, LF, quotes, backslashes and angle brackets from the name", () => {
    expect(
      formatSender('Sky"line\r\nBcc: <x@evil>', "alerts@example.com"),
    ).toBe('"SkylineBcc: x@evil" <alerts@example.com>');
    expect(formatSender("Sky\\line", "alerts@example.com")).toBe(
      '"Skyline" <alerts@example.com>',
    );
  });

  it("gives the bare address without a name, or with nothing left of it", () => {
    expect(formatSender(null, "alerts@example.com")).toBe("alerts@example.com");
    expect(formatSender(' "<>" ', "alerts@example.com")).toBe(
      "alerts@example.com",
    );
  });
});

describe("senderAddressOf", () => {
  it("finds the address in RESEND_FROM written with or without a name", () => {
    expect(senderAddressOf("Maintenance Records <alerts@example.test>")).toBe(
      "alerts@example.test",
    );
    expect(senderAddressOf(" alerts@example.test ")).toBe(
      "alerts@example.test",
    );
  });
});

describe("describeEmailRefusal", () => {
  const cases: [EmailRefusal, string][] = [
    [
      { kind: "http", status: 401, errorName: "validation_error" },
      EMAIL_REFUSALS.invalidKey,
    ],
    [
      { kind: "http", status: 401, errorName: "missing_api_key" },
      EMAIL_REFUSALS.invalidKey,
    ],
    [
      { kind: "http", status: 403, errorName: "restricted_api_key" },
      EMAIL_REFUSALS.invalidKey,
    ],
    [
      { kind: "http", status: 403, errorName: "suspended_api_key" },
      EMAIL_REFUSALS.invalidKey,
    ],
    [
      { kind: "http", status: 403, errorName: "validation_error" },
      EMAIL_REFUSALS.unverifiedDomain,
    ],
    [{ kind: "http", status: 422 }, EMAIL_REFUSALS.refusedSender],
    [
      { kind: "http", status: 400, errorName: "validation_error" },
      EMAIL_REFUSALS.refusedSender,
    ],
    [
      { kind: "http", status: 429, errorName: "rate_limit_exceeded" },
      EMAIL_REFUSALS.rateLimited,
    ],
    [
      { kind: "http", status: 429, errorName: "daily_quota_exceeded" },
      EMAIL_REFUSALS.quotaReached,
    ],
    [
      { kind: "http", status: 429, errorName: "monthly_quota_exceeded" },
      EMAIL_REFUSALS.quotaReached,
    ],
    [{ kind: "http", status: 500 }, EMAIL_REFUSALS.unreachable],
    [{ kind: "http", status: 503 }, EMAIL_REFUSALS.unreachable],
    [{ kind: "http", status: 418 }, EMAIL_REFUSALS.refusedRequest],
    [{ kind: "http", status: 403 }, EMAIL_REFUSALS.invalidKey],
    [{ kind: "http", status: 400 }, EMAIL_REFUSALS.refusedRequest],
    [
      { kind: "http", status: 400, errorName: "invalid_idempotency_key" },
      EMAIL_REFUSALS.refusedRequest,
    ],
    [{ kind: "unreachable" }, EMAIL_REFUSALS.unreachable],
  ];
  it.each(cases)("words Resend's answer %j as a fixed message", (r, text) =>
    expect(describeEmailRefusal(r)).toBe(text),
  );

  it("gives the approved wording", () => {
    expect(EMAIL_REFUSALS).toEqual({
      invalidKey:
        "Resend did not accept this API key. Use a key with sending access from your own Resend account.",
      unverifiedDomain:
        "Resend refused the sender address because its domain is not verified in Resend yet.",
      refusedSender:
        "Resend refused the sender address. Use an address at your own verified domain.",
      rateLimited:
        "Resend is limiting requests from this key. Try again in a minute.",
      quotaReached:
        "Resend's sending quota for this account is used up. Try again after it resets, or raise it in Resend.",
      refusedRequest:
        "Resend refused the test email. Check the key and the sender address.",
      unreachable: "Resend could not be reached. Try again later.",
    });
  });
});

describe("chooseMailer", () => {
  it("chooses a row with a key over the variables, the variables only without a row, and nothing for a row without a key", () => {
    expect(chooseMailer(ROW, ENVIRONMENT, null)).toEqual({
      source: "app",
      sealedKey: SEALED,
      from: "alerts@example.com",
    });
    expect(chooseMailer(null, ENVIRONMENT, null)).toEqual({
      source: "environment",
      from: "Ops <a@example.test>",
    });
    expect(
      chooseMailer({ fromAddress: "alerts@example.com" }, ENVIRONMENT, null),
    ).toEqual({ source: "none" });
    expect(chooseMailer(null, { apiKey: FAKE_KEY }, null)).toEqual({
      source: "none",
    });
    expect(chooseMailer(null, { from: "a@example.test" }, null)).toEqual({
      source: "none",
    });
  });

  it("names the sender after the organization once it has one: bare address for a row, RESEND_FROM as set for the variables before that", () => {
    expect(chooseMailer(ROW, {}, "Skyline")).toMatchObject({
      from: '"Skyline" <alerts@example.com>',
    });
    expect(chooseMailer(null, ENVIRONMENT, "Skyline")).toMatchObject({
      from: '"Skyline" <a@example.test>',
    });
  });
});

describe("emailKeyUnreadable", () => {
  const ON: EmailSettingsStatus = {
    source: "app",
    fromAddress: "alerts@example.com",
    sender: "alerts@example.com",
    version: 1,
    lastTest: { at: 1, accepted: true },
  };

  it("is true when status flags the key, or the last test could not open it", () => {
    expect(EMAIL_KEY_UNREADABLE).toBe(
      "The saved email key cannot be read. Enter it again.",
    );
    expect(emailKeyUnreadable(ON)).toBe(false);
    expect(emailKeyUnreadable({ ...ON, keyUnreadable: true })).toBe(true);
    const lastTest = { at: 2, accepted: false, problem: EMAIL_KEY_UNREADABLE };
    expect(emailKeyUnreadable({ ...ON, lastTest })).toBe(true);
    const refused = { ...lastTest, problem: EMAIL_REFUSALS.invalidKey };
    expect(emailKeyUnreadable({ ...ON, lastTest: refused })).toBe(false);
  });

  it("is false while email is not on the saved key", () => {
    const lastTest = { at: 2, accepted: false, problem: EMAIL_KEY_UNREADABLE };
    expect(emailKeyUnreadable({ ...ON, source: "none", lastTest })).toBe(false);
  });
});

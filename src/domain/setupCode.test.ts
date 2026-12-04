/**
 * Responsibility: Pins the setup code's rules: how a code is made, read back
 *   from what a person types, hashed into its fingerprint, and compared.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/setupCode.ts, ./rejection.
 *
 * The code and hash vectors were computed independently with Node's crypto.
 */
import { describe, expect, it, vi } from "vitest";
import { Rejection } from "./rejection";
import {
  FINGERPRINT_INVALID,
  SETUP_CODE_INPUT_MAX,
  fingerprintOf,
  formatSetupCode,
  generateSetupCode,
  normalizeSetupCode,
  parseFingerprint,
  sameDigest,
  setupCodeHashes,
} from "./setupCode";

const CODE = "0123456789ABCDEFGHJKMNPQR";
const HASHES = {
  selectorHash: "VYlHkQWjamGp8de3hYPshtHBoOZMjYqjDZfvvNdubW4",
  codeHash: "AfS0hfPfZWevX0c-IazeCrQnE_inA1Ji3XbyEyJRBSs",
};
const FORMATTED = /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/;
// Bytes whose code runs through symbols 7 to 31 in order; with the bytes 0–15
// vector it fixes the alphabet's order.
const TAIL = Uint8Array.from([
  58, 18, 165, 177, 174, 124, 35, 41, 210, 182, 190, 51, 173, 243, 190, 248,
]);

describe("generateSetupCode", () => {
  it("makes a code from 125 random bits, in five groups", () => {
    expect(
      generateSetupCode(() => Uint8Array.from({ length: 16 }, (_, i) => i)),
    ).toBe("000G4-0R40M-30E20-9185G-R38E1");
    expect(generateSetupCode(() => new Uint8Array(16).fill(255))).toBe(
      "ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ",
    );
    expect(generateSetupCode(() => TAIL)).toBe("789AB-CDEFG-HJKMN-PQRST-VWXYZ");
  });

  it("reads back every code it makes, whichever of the 32 symbols it holds", () => {
    const symbols = new Set<string>();
    for (let byte = 0; byte < 256; byte++) {
      const code = generateSetupCode(() => new Uint8Array(16).fill(byte));
      expect(normalizeSetupCode(code)).toBe(code.replace(/-/g, ""));
      for (const symbol of code.replace(/-/g, "")) symbols.add(symbol);
    }
    expect(symbols.size).toBe(32);
  });

  it("draws its bytes from crypto.getRandomValues by default", () => {
    const spy = vi
      .spyOn(crypto, "getRandomValues")
      .mockImplementation((bytes) => {
        if (bytes instanceof Uint8Array) bytes.fill(255);
        return bytes;
      });
    try {
      expect(generateSetupCode()).toBe("ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ");
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }
  });

  it("draws a fresh code each time by default", () => {
    const first = generateSetupCode();
    expect(first).toMatch(FORMATTED);
    expect(generateSetupCode()).not.toBe(first);
  });

  it("refuses a random source that gives other than 16 bytes", () => {
    for (const length of [15, 17])
      expect(() => generateSetupCode(() => new Uint8Array(length))).toThrow(
        "16 random bytes",
      );
  });
});

describe("normalizeSetupCode", () => {
  it("normalizes what a person types", () => {
    expect(normalizeSetupCode(" o1234 56789-abcde-fghjk-mnpqr ")).toBe(CODE);
    expect(normalizeSetupCode("I1234-56789-ABCDE-FGHJK-MNPQL")).toBe(
      "1123456789ABCDEFGHJKMNPQ1",
    );
    expect(normalizeSetupCode("OOIIL-56789-ABCDE-FGHJK-MNPQR")).toBe(
      `00111${CODE.slice(5)}`,
    );
    expect(normalizeSetupCode("U1234-56789-ABCDE-FGHJK-MNPQR")).toBeNull();
  });

  it("reads a code wrapped across lines or spaced with tabs", () => {
    expect(normalizeSetupCode("01234\t56789\nABCDE\u00a0FGHJK MNPQR")).toBe(
      CODE,
    );
  });

  it("reads a code pasted from a document, with dashes, invisible marks or full-width digits", () => {
    expect(
      normalizeSetupCode(
        "０１２３４\u201356789\u2011ABCDE\u200bFGHJK\u00adMNPQR",
      ),
    ).toBe(CODE);
    expect(normalizeSetupCode(CODE.replace("A", "\u0410"))).toBeNull();
  });

  it("refuses a code one character short or long", () => {
    expect(normalizeSetupCode(CODE.slice(1))).toBeNull();
    expect(normalizeSetupCode(`${CODE}0`)).toBeNull();
  });

  it("refuses input over the length limit, even if it would read", () => {
    const padded = (length: number) => CODE.padEnd(length, " ");
    expect(normalizeSetupCode(padded(SETUP_CODE_INPUT_MAX))).toBe(CODE);
    expect(normalizeSetupCode(padded(SETUP_CODE_INPUT_MAX + 1))).toBeNull();
  });

  it("reads back the code it formats", () => {
    expect(formatSetupCode(CODE)).toBe("01234-56789-ABCDE-FGHJK-MNPQR");
    expect(normalizeSetupCode(formatSetupCode(CODE))).toBe(CODE);
  });
});

describe("setupCodeHashes", () => {
  it("hashes the 15-character selector and the whole code", async () => {
    const h = await setupCodeHashes(CODE);
    expect(h).toEqual(HASHES);
    expect(parseFingerprint(fingerprintOf(h))).toEqual(h);
  });

  it("refuses to hash a code that was not normalized", async () => {
    await expect(setupCodeHashes(formatSetupCode(CODE))).rejects.toThrow(
      "normalized",
    );
  });
});

describe("parseFingerprint", () => {
  const fingerprint = `sc1.${HASHES.selectorHash}.${HASHES.codeHash}`;

  it("writes sc1, the selector hash and the code hash", () => {
    expect(fingerprintOf(HASHES)).toBe(fingerprint);
  });

  it("reads a fingerprint pasted with spaces or a line break around it", () => {
    expect(parseFingerprint(` ${fingerprint}\n`)).toEqual(HASHES);
  });

  it("refuses a fingerprint with another prefix, another length or other characters", () => {
    const refused = [
      "",
      fingerprint.replace("sc1.", "sc2."),
      fingerprint.replace("sc1.", "SC1."),
      fingerprint.replace("sc1.", ""),
      `x${fingerprint}`,
      `${fingerprint}.${HASHES.codeHash}`,
      fingerprint.slice(0, -1),
      `${fingerprint}A`,
      fingerprint.replace(".Af", ".A+"),
      fingerprint.replace("VY", "V/"),
      `${fingerprint.slice(0, -1)}=`,
    ];
    for (const text of refused) {
      expect(() => parseFingerprint(text)).toThrow(Rejection);
      expect(() => parseFingerprint(text)).toThrow(FINGERPRINT_INVALID);
    }
  });
});

describe("sameDigest", () => {
  it("compares digests without stopping at the first difference", () => {
    const { codeHash } = HASHES;
    const changedAt = (index: number) => {
      const other = codeHash[index] === "_" ? "-" : "_";
      return `${codeHash.slice(0, index)}${other}${codeHash.slice(index + 1)}`;
    };
    expect(sameDigest(codeHash, HASHES.codeHash)).toBe(true);
    for (let index = 0; index < codeHash.length; index++)
      expect(sameDigest(codeHash, changedAt(index)), `${index}`).toBe(false);
    expect(sameDigest(codeHash, codeHash.slice(0, -1))).toBe(false);
    expect(sameDigest(codeHash, `${codeHash}A`)).toBe(false);
  });

  it("matches only strings of a digest's length, so a deleted hash never does", () => {
    expect(sameDigest("", "")).toBe(false);
    expect(sameDigest("", HASHES.codeHash)).toBe(false);
    expect(sameDigest(HASHES.codeHash, "")).toBe(false);
    expect(sameDigest("abc", "abc")).toBe(false);
  });
});

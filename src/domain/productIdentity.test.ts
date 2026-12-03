/**
 * Responsibility: Pins the product name, and the words exports use in its
 *   place, so a rename is a deliberate change.
 * Layer: Test. Exercises src/domain/productIdentity.ts only.
 * Dependencies: src/domain/productIdentity.ts.
 */
import { describe, expect, it } from "vitest";
import { PRODUCT_NAME, THIS_SYSTEM } from "./productIdentity";

describe("PRODUCT_NAME", () => {
  it("is the placeholder name until the owner chooses one", () => {
    expect(PRODUCT_NAME).toBe("Maintenance Records");
  });
});

describe("THIS_SYSTEM", () => {
  it("names the records system without the product's name", () => {
    expect(THIS_SYSTEM).toBe("this records system");
  });
});

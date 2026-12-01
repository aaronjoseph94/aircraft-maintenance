/**
 * Responsibility: Pins the product name so a rename is a deliberate change.
 * Layer: Test. Exercises src/domain/productIdentity.ts only.
 * Dependencies: src/domain/productIdentity.ts.
 */
import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "./productIdentity";

describe("PRODUCT_NAME", () => {
  it("is the placeholder name until the owner chooses one", () => {
    expect(PRODUCT_NAME).toBe("Maintenance Records");
  });
});

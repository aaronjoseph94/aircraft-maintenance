/**
 * Responsibility: Works out the cost of one stock unit from an invoice total
 *   and the quantity it covers, and answers each edit of the stock form's
 *   Unit cost, Invoice total and Qty fields.
 * Layer: Domain. Pure functions over numbers and field text; no I/O, no React.
 * Dependencies: src/domain/costs/units.ts (CENTS_PER_DOLLAR).
 *
 * A stock lot stores the cost of one unit and values the lot at that cost
 * times its quantity, but an invoice gives one total for the whole quantity.
 * Typing the total as the unit cost counts the quantity twice.
 *
 * A number field that refused a typed comma keeps the digits typed after it
 * (the browser reads "99,50" as 9950), so nothing is worked out from a field
 * the form reports as refused.
 */
import { CENTS_PER_DOLLAR } from "./costs/units";

/**
 * The cost of one unit when an invoice gives the total for a quantity.
 *
 * @param total - Invoice total in dollars.
 * @param quantity - Units received.
 * @returns Dollars per unit rounded half up to the cent, or undefined when
 *   either number is not finite, the total is negative or too large to count
 *   in whole cents exactly, the quantity is not above zero, or the result
 *   is more than a stock lot records (a tiny quantity can push it past that).
 */
export function unitCostFromTotal(
  total: number,
  quantity: number,
): number | undefined {
  if (!Number.isFinite(total) || total < 0) return undefined;
  if (!isUsableQuantity(quantity)) return undefined;
  // A total typed with a third decimal is rounded to the cent first, on the
  // number the browser hands over: 1.005 is held just below the half cent, so
  // it counts as 100 cents, not 101.
  const totalCents = Math.round(total * CENTS_PER_DOLLAR);
  // Past this a cent count is no longer exact; it is also the largest cost a
  // stock lot records (stockSchema), so nothing is lost by refusing it here.
  if (!Number.isSafeInteger(totalCents)) return undefined;
  const unitCents = Math.round(totalCents / quantity);
  // Dividing by a quantity near zero gives Infinity or a cost past that same
  // largest cost; neither can be saved, so neither is offered.
  if (!Number.isSafeInteger(unitCents)) return undefined;
  return unitCents / CENTS_PER_DOLLAR;
}

/** The fields the stock form's cost section reads or changes. */
export type UnitCostField = "cost" | "total" | "quantity";

/**
 * The text of the three fields. Only `cost` is saved: `total` and `quantity`
 * (the Qty field, kept here so the total can be divided by it) are inputs to
 * the working.
 */
export interface UnitCostEntry {
  cost: string;
  total: string;
  quantity: string;
  /**
   * The fields of Invoice total and Qty whose entry the number-entry guard
   * refused; nothing is worked out while one is listed.
   */
  refused: readonly UnitCostField[];
  /**
   * The fields the last edit wrote itself. A guard mark on one describes
   * text that is gone, so the form lifts it.
   */
  rewritten: readonly ("cost" | "total")[];
}

/** One edit: the field the person changed and the text it now holds. */
export interface UnitCostEdit {
  field: UnitCostField;
  text: string;
  /**
   * The guard has marked the field refused. Ignored for the unit cost, which
   * is saved as typed and has the form's own Save check.
   */
  refused?: boolean;
}

/**
 * The fields of a stock item that is opened.
 *
 * @param storedCost - The unit cost the item records, if any.
 * @returns The stored cost as the field shows it, an empty total, a
 *   quantity not yet read from the form, and nothing refused or rewritten.
 */
export function startUnitCostEntry(storedCost?: number): UnitCostEntry {
  const cost = storedCost === undefined ? "" : String(storedCost);
  return { cost, total: "", quantity: "", refused: [], rewritten: [] };
}

/**
 * The fields after the person edits one.
 *
 * Typing a unit cost clears the total: the person's number wins, and nothing
 * is recalculated behind it. Editing the total or the quantity sets the unit
 * cost from the total, but only while a total is typed, neither it nor the
 * quantity is refused, and both give a result; otherwise the unit cost stays
 * as it is and the edit is accepted as typed.
 *
 * @param entry - The fields before the edit.
 * @param edit - The field changed, its new text, and whether it is refused.
 * @returns The fields after, with a worked-out unit cost to the cent, the
 *   fields still refused, and the fields this edit wrote itself.
 */
export function editUnitCost(
  entry: UnitCostEntry,
  edit: UnitCostEdit,
): UnitCostEntry {
  if (edit.field === "cost") {
    const refused = entry.refused.filter((field) => field !== "total");
    return {
      ...entry,
      cost: edit.text,
      total: "",
      refused,
      rewritten: ["total"],
    };
  }
  const refused = refusedAfter(entry.refused, edit);
  const base = { ...entry, refused, rewritten: [] };
  const edited =
    edit.field === "total"
      ? { ...base, total: edit.text }
      : { ...base, quantity: edit.text };
  const unitCost = workedOutCost(edited);
  return unitCost === undefined
    ? edited
    : { ...edited, cost: unitCost.toFixed(2), rewritten: ["cost"] };
}

/**
 * The line under the cost fields.
 *
 * @param entry - The fields as they stand.
 * @returns The working, such as "Unit cost 33.33 × 3 = 99.99", with how far
 *   rounding moved the product from the typed total, such as " (1 cent
 *   rounding)"; "Enter the quantity to work out the unit cost." when a
 *   total is typed and the quantity is empty, zero, refused or not a number;
 *   "" when there is nothing to say.
 */
export function unitCostLine(entry: UnitCostEntry): string {
  if (entry.total.trim() === "") return "";
  const unitCost = workedOutCost(entry);
  if (unitCost !== undefined) return workingLine(unitCost, entry);
  return hasUsableQuantity(entry)
    ? ""
    : "Enter the quantity to work out the unit cost.";
}

const isUsableQuantity = (quantity: number) =>
  Number.isFinite(quantity) && quantity > 0;

// Blank text is NaN, not 0, so an empty field never reads as an amount.
function amountOf(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

function workedOutCost(entry: UnitCostEntry): number | undefined {
  if (entry.refused.length > 0) return undefined;
  return unitCostFromTotal(amountOf(entry.total), amountOf(entry.quantity));
}

function hasUsableQuantity(entry: UnitCostEntry): boolean {
  return (
    !entry.refused.includes("quantity") &&
    isUsableQuantity(amountOf(entry.quantity))
  );
}

function refusedAfter(
  refused: readonly UnitCostField[],
  edit: UnitCostEdit,
): readonly UnitCostField[] {
  const others = refused.filter((field) => field !== edit.field);
  return edit.refused ? [...others, edit.field] : others;
}

function workingLine(unitCost: number, entry: UnitCostEntry): string {
  const quantity = amountOf(entry.quantity);
  const unitCents = Math.round(unitCost * CENTS_PER_DOLLAR);
  const productCents = Math.round(unitCents * quantity);
  const totalCents = Math.round(amountOf(entry.total) * CENTS_PER_DOLLAR);
  const [unit, product] = [dollars(unitCents), dollars(productCents)];
  const line = `Unit cost ${unit} × ${quantity} = ${product}`;
  const gap = Math.abs(productCents - totalCents);
  if (gap === 0) return line;
  return `${line} (${gap} ${gap === 1 ? "cent" : "cents"} rounding)`;
}

function dollars(cents: number): string {
  return (cents / CENTS_PER_DOLLAR).toFixed(2);
}

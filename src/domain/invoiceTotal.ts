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
 * (the browser reads "99,50" as 9950), and the guard fires no event for the
 * refusal or for lifting its mark. So every edit brings the marks of all
 * three fields, nothing is worked out from a marked total or Qty, and a cost
 * the form filled in is put back to the one that stood before it when the
 * total is emptied or marked: a doubtful total leaves nothing in the saved
 * field. A cost the person types is never put back over, only filled over
 * by a total typed after it.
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
 * The text of the three fields and the working under them. Only `cost` is
 * saved: `total` and `quantity` (the Qty field, kept here so the total can be
 * divided by it) are inputs to the working.
 */
export interface UnitCostEntry {
  cost: string;
  total: string;
  quantity: string;
  /**
   * What the last edit has to say: the working, or that the cost was put
   * back or cleared; "" when there is nothing to say.
   */
  line: string;
  /**
   * The cost that stood in the field before the form first filled it from the
   * total, put back when the total is emptied or marked. Undefined while the
   * cost is the person's own, typed or stored.
   */
  earlierCost: string | undefined;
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
   * The fields holding the number-entry guard's mark as the edit arrives,
   * read from all three inputs and not only the one edited: the guard marks a
   * refused comma, and lifts a mark at a typed point, without any event.
   */
  marked: readonly UnitCostField[];
}

/**
 * The fields of a stock item that is opened.
 *
 * @param storedCost - The unit cost the item records, if any.
 * @returns The stored cost as the field shows it, an empty total, a
 *   quantity not yet read from the form, no line and nothing rewritten.
 */
export function startUnitCostEntry(storedCost?: number): UnitCostEntry {
  const cost = storedCost === undefined ? "" : String(storedCost);
  const entry = { cost, total: "", quantity: "", line: "" };
  return { ...entry, earlierCost: undefined, rewritten: [] };
}

/**
 * The fields after the person edits one.
 *
 * Typing a unit cost clears the total and forgets any earlier cost: the
 * person's number wins, and nothing is put back over it. Editing the total
 * or the quantity fills the unit cost from the total, but only while a total
 * is typed, neither it nor the quantity is marked, and both give a result;
 * the first fill remembers the cost that stood there. When the total is
 * emptied or marked, or gives no result though the quantity is good, that
 * earlier cost (empty if it was) is put back and the line says so. Otherwise
 * the unit cost stays as it is and the edit is accepted as typed.
 *
 * @param entry - The fields before the edit.
 * @param edit - The field changed, its new text, and the fields marked now.
 * @returns The fields after, with a worked-out unit cost to the cent, the
 *   line, and the fields this edit wrote itself.
 */
export function editUnitCost(
  entry: UnitCostEntry,
  edit: UnitCostEdit,
): UnitCostEntry {
  if (edit.field === "cost") {
    const own = { ...entry, cost: edit.text, total: "", line: "" };
    return { ...own, earlierCost: undefined, rewritten: ["total"] };
  }
  const edited = withText(entry, edit);
  const unitCost = workedOutCost(edited, edit.marked);
  const line = lineFor(edited, unitCost, edit.marked);
  if (unitCost !== undefined) return fillCost(edited, unitCost, line, edit);
  if (isTotalDoubtful(edited, edit.marked)) return restoreCost(edited, line);
  return { ...edited, line, rewritten: [] };
}

const isUsableQuantity = (quantity: number) =>
  Number.isFinite(quantity) && quantity > 0;

// Blank text is NaN, not 0, so an empty field never reads as an amount.
function amountOf(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

function withText(entry: UnitCostEntry, edit: UnitCostEdit): UnitCostEntry {
  return edit.field === "total"
    ? { ...entry, total: edit.text }
    : { ...entry, quantity: edit.text };
}

// Asked only when nothing could be worked out. With a quantity to divide by,
// the numbers failed (a total past the largest cost, a negative one, a tiny
// quantity), and the cost of the digits typed before must not stay beside a
// total it no longer matches.
function isTotalDoubtful(
  entry: UnitCostEntry,
  marked: readonly UnitCostField[],
): boolean {
  if (marked.includes("total") || entry.total.trim() === "") return true;
  return hasUsableQuantity(entry, marked);
}

function hasUsableQuantity(
  entry: UnitCostEntry,
  marked: readonly UnitCostField[],
): boolean {
  return (
    !marked.includes("quantity") && isUsableQuantity(amountOf(entry.quantity))
  );
}

// A cost the guard had marked is not worth putting back, so it is remembered
// as empty.
function fillCost(
  entry: UnitCostEntry,
  unitCost: number,
  line: string,
  edit: UnitCostEdit,
): UnitCostEntry {
  const standing = edit.marked.includes("cost") ? "" : entry.cost;
  const earlierCost = entry.earlierCost ?? standing;
  const cost = unitCost.toFixed(2);
  return { ...entry, cost, earlierCost, line, rewritten: ["cost"] };
}

function restoreCost(entry: UnitCostEntry, line: string): UnitCostEntry {
  const cost = entry.earlierCost;
  if (cost === undefined) return { ...entry, line, rewritten: [] };
  const restored = { cost, earlierCost: undefined, line: restoredLine(cost) };
  return { ...entry, ...restored, rewritten: ["cost"] };
}

// An emptied live region announces nothing, so the last thing heard would be
// the working of a cost the field no longer holds.
function restoredLine(cost: string): string {
  if (cost.trim() === "") return "Unit cost cleared.";
  const cents = Math.round(amountOf(cost) * CENTS_PER_DOLLAR);
  return `Unit cost put back to ${dollars(cents)}.`;
}

function workedOutCost(
  entry: UnitCostEntry,
  marked: readonly UnitCostField[],
): number | undefined {
  if (marked.includes("total") || marked.includes("quantity")) return undefined;
  return unitCostFromTotal(amountOf(entry.total), amountOf(entry.quantity));
}

// The working, such as "Unit cost 33.33 × 3 = 99.99", or the reason there is
// none: a typed total with no quantity to divide it by.
function lineFor(
  entry: UnitCostEntry,
  unitCost: number | undefined,
  marked: readonly UnitCostField[],
): string {
  if (entry.total.trim() === "") return "";
  if (unitCost !== undefined) return workingLine(unitCost, entry);
  if (hasUsableQuantity(entry, marked)) return "";
  return "Enter the quantity to work out the unit cost.";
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

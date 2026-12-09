/**
 * Responsibility: The stock form's cost fields: Unit cost, an optional
 *   Invoice total that fills it, and the line that shows the working.
 * Layer: UI. The rules and arithmetic live in src/domain/invoiceTotal.ts; the
 *   saved field stays `cost`, read by the form's own save.
 * Dependencies: react, src/domain/invoiceTotal.ts, src/domain/management.ts
 *   (Stock type), ./numberEntry.ts (the guard's mark), ./ui.tsx (Field).
 *
 * The Qty field belongs to the Stock section above, so this reads it from the
 * form instead of moving it.
 */
import { useEffect, useId, useReducer, useRef, type RefObject } from "react";
import {
  editUnitCost,
  startUnitCostEntry,
  unitCostLine,
  type UnitCostEdit,
  type UnitCostEntry,
  type UnitCostField,
} from "../domain/invoiceTotal";
import type { Stock } from "../domain/management";
import { clearNumberEntryMark, hasNumberEntryMark } from "./numberEntry";
import { Field } from "./ui";

const QUANTITY_FIELD = "quantity";

/**
 * Unit cost and Invoice total, side by side, with the working under them.
 *
 * Only Unit cost has a `name`, so the form's save reads it as it always has
 * and the invoice total is never sent or stored. The working sits in a live
 * region that exists before its text arrives, and Unit cost is described by
 * it, so a screen reader hears each result as it changes.
 *
 * @param props.item - The saved item being edited; its unit cost is shown,
 *   and the invoice total starts empty. Undefined for a new item.
 */
export function StockCostFields({ item }: { item: Stock | undefined }) {
  const [entry, edit] = useReducer(
    editUnitCost,
    item?.cost,
    startUnitCostEntry,
  );
  const costInput = useRef<HTMLInputElement>(null);
  const totalInput = useRef<HTMLInputElement>(null);
  useQuantityFromForm(costInput, edit);
  useClearRewrittenMarks(entry, costInput, totalInput);
  const lineId = useId();
  return (
    <>
      <div className="form-grid">
        <UnitCostInput
          value={entry.cost}
          inputRef={costInput}
          lineId={lineId}
          onEdit={edit}
        />
        <InvoiceTotalInput
          value={entry.total}
          inputRef={totalInput}
          onEdit={edit}
        />
      </div>
      <p id={lineId} className="muted form-hint" aria-live="polite">
        {unitCostLine(entry)}
      </p>
    </>
  );
}

// step "any": the total is never saved, so a third decimal (100.005) must not
// stop Save. min stays, so a negative total is still flagged.
function InvoiceTotalInput({
  value,
  inputRef,
  onEdit,
}: {
  value: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onEdit: (edit: UnitCostEdit) => void;
}) {
  return (
    <Field
      label="Invoice total"
      hint="Fills unit cost from the total and the quantity."
    >
      <input
        ref={inputRef}
        type="number"
        min="0"
        step="any"
        value={value}
        onChange={(e) => onEdit(readEdit("total", e.target))}
      />
    </Field>
  );
}

// Built by hand rather than with Field, which would replace the description
// of the working with the hint alone.
function UnitCostInput({
  value,
  inputRef,
  lineId,
  onEdit,
}: {
  value: string;
  inputRef: RefObject<HTMLInputElement | null>;
  lineId: string;
  onEdit: (edit: UnitCostEdit) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="field">
      <label htmlFor={id}>Unit cost</label>
      <input
        id={id}
        ref={inputRef}
        name="cost"
        type="number"
        min="0"
        step="0.01"
        value={value}
        aria-describedby={`${hintId} ${lineId}`}
        onChange={(e) => onEdit(readEdit("cost", e.target))}
      />
      <small id={hintId}>Cost of one unit, not the invoice total.</small>
    </div>
  );
}

// Reads the form's Qty field once it is on the page and again on every
// change, so the form's own Qty input stays uncontrolled and where it is.
function useQuantityFromForm(
  anchor: RefObject<HTMLInputElement | null>,
  edit: (edit: UnitCostEdit) => void,
) {
  useEffect(() => {
    const field = anchor.current?.form?.elements.namedItem(QUANTITY_FIELD);
    if (!(field instanceof HTMLInputElement)) return;
    const read = () => edit(readEdit("quantity", field));
    read();
    field.addEventListener("input", read);
    return () => field.removeEventListener("input", read);
  }, [anchor, edit]);
}

// The guard marks a field it refused text in before the input event that
// carries the digits typed after it, so the mark is read as the event arrives.
function readEdit(field: UnitCostField, input: HTMLInputElement): UnitCostEdit {
  return { field, text: input.value, refused: hasNumberEntryMark(input) };
}

// The form clears the total and works the unit cost out without an input
// event, so the guard never sees those writes. A mark left on either would
// block Save on text that is gone, or flag a unit cost the person did not
// type. It runs on each edit only: a mark the guard sets later is left alone.
function useClearRewrittenMarks(
  entry: UnitCostEntry,
  costInput: RefObject<HTMLInputElement | null>,
  totalInput: RefObject<HTMLInputElement | null>,
) {
  useEffect(() => {
    const inputs = { cost: costInput.current, total: totalInput.current };
    for (const field of entry.rewritten) {
      const input = inputs[field];
      if (input) clearNumberEntryMark(input);
    }
  }, [entry, costInput, totalInput]);
}

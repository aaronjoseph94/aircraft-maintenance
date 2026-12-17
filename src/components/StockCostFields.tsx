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
import {
  useCallback,
  useEffect,
  useId,
  useReducer,
  useRef,
  type Dispatch,
  type RefObject,
} from "react";
import {
  editUnitCost,
  startUnitCostEntry,
  type UnitCostEdit,
  type UnitCostEntry,
  type UnitCostField,
} from "../domain/invoiceTotal";
import type { Stock } from "../domain/management";
import { clearNumberEntryMark, hasNumberEntryMark } from "./numberEntry";
import { Field } from "./ui";

const QUANTITY_FIELD = "quantity";
const COST_FIELDS: readonly UnitCostField[] = ["cost", "total", "quantity"];

/** Tells the entry which field changed; the input is the one that fired. */
type EditField = (field: UnitCostField, input: HTMLInputElement) => void;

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
 * @param props.locked - Shows both fields read-only: the member may not change
 *   a saved lot's unit cost (the domain refuses it as well).
 */
export function StockCostFields({
  item,
  locked = false,
}: {
  item: Stock | undefined;
  locked?: boolean;
}) {
  const [entry, dispatch] = useReducer(
    editUnitCost,
    item?.cost,
    startUnitCostEntry,
  );
  const costInput = useRef<HTMLInputElement>(null);
  const totalInput = useRef<HTMLInputElement>(null);
  const edit = useEditField(dispatch, costInput, totalInput);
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
          locked={locked}
        />
        <InvoiceTotalInput
          value={entry.total}
          inputRef={totalInput}
          onEdit={edit}
          locked={locked}
        />
      </div>
      <p id={lineId} className="muted form-hint" aria-live="polite">
        {entry.line}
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
  locked,
}: {
  value: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onEdit: EditField;
  locked: boolean;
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
        readOnly={locked}
        onChange={(e) => onEdit("total", e.target)}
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
  locked,
}: {
  value: string;
  inputRef: RefObject<HTMLInputElement | null>;
  lineId: string;
  onEdit: EditField;
  locked: boolean;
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
        readOnly={locked}
        aria-describedby={`${hintId} ${lineId}`}
        onChange={(e) => onEdit("cost", e.target)}
      />
      <small id={hintId}>
        {locked
          ? "A Flight Program administrator changes a lot's unit cost."
          : "Cost of one unit, not the invoice total."}
      </small>
    </div>
  );
}

// Dispatches an edit with the guard's mark read afresh from all three inputs.
// The guard marks a refused comma, and lifts a mark at a typed point, without
// an event, so a mark kept from an earlier edit can disagree with the field.
function useEditField(
  dispatch: Dispatch<UnitCostEdit>,
  costInput: RefObject<HTMLInputElement | null>,
  totalInput: RefObject<HTMLInputElement | null>,
): EditField {
  return useCallback(
    (field, input) => {
      const inputs = {
        cost: costInput.current,
        total: totalInput.current,
        quantity: quantityField(costInput),
      };
      const marked = COST_FIELDS.filter((name) => {
        const marker = inputs[name];
        return marker !== null && hasNumberEntryMark(marker);
      });
      dispatch({ field, text: input.value, marked });
    },
    [dispatch, costInput, totalInput],
  );
}

// The form's own Qty input, found through the form the Unit cost sits in.
function quantityField(
  anchor: RefObject<HTMLInputElement | null>,
): HTMLInputElement | null {
  const field = anchor.current?.form?.elements.namedItem(QUANTITY_FIELD);
  return field instanceof HTMLInputElement ? field : null;
}

// Reads the form's Qty field once it is on the page and again on every
// change, so the form's own Qty input stays uncontrolled and where it is.
function useQuantityFromForm(
  anchor: RefObject<HTMLInputElement | null>,
  edit: EditField,
) {
  useEffect(() => {
    const field = quantityField(anchor);
    if (!field) return;
    const read = () => edit(QUANTITY_FIELD, field);
    read();
    field.addEventListener("input", read);
    return () => field.removeEventListener("input", read);
  }, [anchor, edit]);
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

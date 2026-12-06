/**
 * Responsibility: One vendor's order history and what was ordered on it,
 *   with older orders loaded page by page.
 * Layer: UI. A dialog over src/data/historyPages; the rules are the
 *   domain's.
 * Dependencies: react, src/data (store, historyPages), src/domain (vendors,
 *   purchaseOrders, management and model types, costs/units),
 *   ./HistoryPager, ./DataTable, ./ui, ./design.
 *
 * The workspace keeps open orders and those changed in the window (H5,
 * ADR-0013), so a vendor's whole history needs its older pages: the totals
 * say they cover the orders listed.
 */
import { useMemo } from "react";
import { useWorkspace } from "../data/store";
import { useHistoryPages, withHistory } from "../data/historyPages";
import { orderedSpend, vendorOrders } from "../domain/vendors";
import {
  poStatus,
  poTotal,
  type PurchaseOrder,
} from "../domain/purchaseOrders";
import type { Vendor } from "../domain/management";
import { CENTS_PER_DOLLAR } from "../domain/costs/units";
import { HistoryPager, windowSummary } from "./HistoryPager";
import { Modal } from "./ui";
import { EmptyState } from "./design";
import { Pager, SortableTh, useTableView, type TableSorts } from "./DataTable";

const ORDER_SORTS = {
  number: { type: "text", value: (p) => p.number },
  status: { type: "text", value: (p) => poStatus(p) },
  created: { type: "date", value: (p) => p.createdAt },
  total: { type: "number", value: (p) => poTotal(p) },
} satisfies TableSorts<PurchaseOrder>;

/**
 * The dialog listing a vendor's purchase orders, newest first until a
 * column is sorted and ten a page, with the total ordered on those listed,
 * by currency, and Load older.
 *
 * @param props.vendor - The vendor, matched by name as vendorKey matches.
 * @param props.onClose - Closes the dialog.
 */
export function VendorOrders({
  vendor,
  onClose,
}: {
  vendor: Vendor;
  onClose: () => void;
}) {
  const { snapshot } = useWorkspace();
  const pages = useHistoryPages({
    kind: "purchaseOrders",
    vendor: vendor.name,
  });
  const orders = useMemo(() => {
    const s = snapshot && withHistory(snapshot, pages.records);
    return vendorOrders(s?.purchaseOrders ?? [], vendor.name);
  }, [snapshot, pages.records, vendor.name]);
  const loaded = pages.records.purchaseOrders.length;
  return (
    <Modal title={`Orders · ${vendor.name}`} wide onClose={onClose}>
      <OrderedTotal orders={orders} />
      {orders.length ? (
        <OrderTable orders={orders} />
      ) : (
        <EmptyState title="No orders listed">
          Load older orders to see this vendor's earlier purchasing.
        </EmptyState>
      )}
      <HistoryPager
        pages={pages}
        summary={windowSummary("purchaseOrders", loaded, "order")}
      />
    </Modal>
  );
}

function OrderedTotal({ orders }: { orders: PurchaseOrder[] }) {
  const spend = orderedSpend(orders);
  if (!spend.length) return null;
  return (
    <p>
      Ordered on the orders listed:{" "}
      {spend.map((s) => cash(s.cents, s.currency)).join(" · ")}
    </p>
  );
}

function OrderTable({ orders }: { orders: PurchaseOrder[] }) {
  const view = useTableView(orders, ORDER_SORTS);
  return (
    <>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <SortableTh {...view.th("number")}>PO number</SortableTh>
              <SortableTh {...view.th("status")}>Status</SortableTh>
              <SortableTh {...view.th("created")}>Created</SortableTh>
              <SortableTh numeric {...view.th("total")}>
                Total
              </SortableTh>
            </tr>
          </thead>
          <tbody key={view.motionKey} className="dt-body">
            {view.rows.map((p) => (
              <tr key={p.uuid}>
                <td>{p.number}</td>
                <td>{poStatus(p)}</td>
                <td>{new Date(p.createdAt).toISOString().slice(0, 10)}</td>
                <td className="dt-num">{cash(poTotal(p), p.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager {...view.pager} label="Vendor order pages" />
    </>
  );
}

function cash(cents: number, currency: string) {
  return `${currency} ${(cents / CENTS_PER_DOLLAR).toFixed(2)}`;
}

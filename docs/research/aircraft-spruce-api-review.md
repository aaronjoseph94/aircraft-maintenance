# Aircraft Spruce API review

Observed 2026-10-21. What the Aircraft Spruce download endpoints accept and return, and what they leave unverified. Each verified behaviour comes from a read-only request; no orders were placed. These are observations, not guarantees about the API contract.

## Products endpoint

A JSON POST to [download/products](https://www.aircraftspruce.com/api/download/products) with `userid`, `password` and `apikey` returns HTTP 200 with `status: true`, plus `url`, `expires` and `size`. The `url` is a temporary HTTPS download address for a CSV catalog with one row per supplier part number (PN).

A cached export response may return `url`, `expires` and `size` without a `status` field. The integration accepts this variant after validating the HTTPS download address and CSV structure, but still rejects explicit failure status values.

## Catalog fields and proposed application use

| Observed columns                                                         | Proposed use and limitations                                                                                                                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PN, DESCRIPTION                                                          | Vendor product search and PO description. Keep supplier PN separate from any internal/manufacturer part identifier until mappings are verified. Some descriptions are blank.                   |
| RETAILPRICE, DISCOUNT, NETPRICE                                          | Draft pricing display. Confirm currency, account pricing rules, discount meaning, and price validity before adopting NETPRICE as a PO unit price. No explicit currency column is present.      |
| GA-AVAIL, CA-AVAIL, CANADA-AVAIL, IL-AVAIL, TX-AVAIL, PA-AVAIL, AZ-AVAIL | Display supplier availability by the feed's location codes with a fetch timestamp. These are supplier values, not local inventory. Blank values must remain unknown rather than becoming zero. |
| Matching location -DUE columns                                           | Display supplier due text. Values include dates and CALL; do not parse every value as a guaranteed delivery date.                                                                              |
| UOM                                                                      | Unit-of-measure mapping. Observed units include EA, PC, PACK, KIT, FT, GAL. Verify pack quantities and conversion before mapping to the app's integer order quantities.                        |
| MFG                                                                      | Preserve supplier manufacturer metadata pending documentation of its format.                                                                                                                   |
| CORE                                                                     | Preserve raw value; observed entries look like part identifiers, so do not interpret this as a monetary core charge.                                                                           |
| DIMS, WEIGHT, HAZ, OVERSIZE                                              | Shipping-related metadata. Confirm dimensions/weight units and flag meanings. HAZ and OVERSIZE contain codes beyond Y/N.                                                                       |
| URL, IMAGE, SECTION, CATEGORY                                            | Product links, images, and browsing filters. Not every row has them.                                                                                                                           |
| VOLDISC, SPECIAL, AVCODE                                                 | Preserve raw codes; meanings and pricing effects remain unverified.                                                                                                                            |

## Integration recommendation

1. Store the feed in a vendor catalog linked to the Aircraft Spruce vendor record; do not import it as stock on hand.
2. Add product search to parts requests and draft PO lines, with explicit internal-part mapping and unit review.
3. Display supplier availability and due text separately from local on-hand/reserved quantities. Show when the feed was fetched.
4. Copy reviewed values into draft POs. Catalog refreshes must not silently rewrite historical or issued orders. Confirm currency before converting price strings to integer minor units.
5. Keep the existing PO receipt transaction as the point where local stock increases and request allocations become reservations.

The existing PO model supports vendor references, integer quantities and unit cents, shipment tracking, receipts, and serialized component details; it does not currently contain an external vendor order identifier or submission state. See [PO domain](../../src/domain/purchaseOrders.ts), [vendors](../vendors.md), [purchase orders](../purchase-orders.md), and [parts requests](../parts-and-repair-requests.md).

## Orders endpoint

### Request

The [download/orders endpoint](https://www.aircraftspruce.com/api/download/orders) takes the same three credential fields as the products endpoint. Its documented request parameters are optional exact order selection (`order`), status filtering (`I` invoiced, `D` cancelled), order and ship date ranges (for example `order_from` and `order_to`, as `MM/DD/YYYY`), and PO-number search (`po`, with `%` for partial matching). `fields` is required. Upper date bounds are described as before the given date, so a request inclusive through October 21 uses October 22 as its upper boundary.

A request without the parameters it needs returns HTTP 200 with `{"status":0,"error":"052 '' is not valid"}` and no download URL: an application-level failure despite HTTP 200. The message does not say which value is missing or invalid.

### Response

A valid request returns `status: true` and a temporary download URL for a CSV with exactly the requested `fields` as headers. The documented fields include `ORN`, `DATEORDER`, `DATESHIP`, `SHIPVIA`, `CARRIER`, `TRACKING`, `INVAMOUNT`, `PONO`, invoice and status fields, and the line-detail fields `PARTS`, `DESCS`, `QOS`, `QPS`, `QSS`, `QBOS`, `NPS`, `DSS`, `GPS`, `EXTS` for parts, descriptions, ordered/to-pick/shipped/backordered quantities and pricing.

Although the documentation calls the line-detail fields arrays, the CSV carries individual scalar values on repeated order rows, not JSON arrays in cells. Some quantity and price values are blank; retain them as unknown. The field names suggest their meaning, but precise semantics and currency remain undocumented. Row granularity is not established, so a row count is not a count of distinct orders or shipments. Exact row identity, non-product rows, duplicate-part handling, numeric price scale, and shipment-versus-cumulative quantity semantics still require verification before automated reconciliation.

### Recommended use

Use exact PONO matching to propose links to internal POs, require review for missing or ambiguous matches, and persist the confirmed external order association. Let an administrator link an exported order reference to an existing internal PO by hand. Show line-level supplier ordered/shipped/backordered values and invoice/tracking references separately from local receipt state. Synchronization must reconcile snapshots rather than repeatedly append the same shipments. Import into existing quantity-bearing shipment records only after line matching and quantity semantics are verified. Receipt confirmation remains manual and controls local inventory.

## Still unverified

Neither endpoint establishes cart creation, order submission, live quoting, a live status API, cancellation, invoice retrieval, webhook support, or a sandbox. Request limits and refresh frequency are also unknown. Do not implement or probe guessed order-changing endpoints.

The [documentation index](https://www.aircraftspruce.com/apidocs/) and [apps page](https://www.aircraftspruce.com/apidocs/apps.html) return HTTP 403 for unauthenticated access. Successful API-key authentication on the catalog endpoint does not establish a documentation login session. See [public documentation review](#public-documentation-review). An accessible documentation export or documented authentication procedure is needed to verify additional capabilities.

## Public documentation review

Reviewed 2026-10-21. Scope: public first-party sources only; no credentials or authenticated API calls were used for this review.

### Findings

- Direct unauthenticated HTTPS requests to the [API documentation index](https://www.aircraftspruce.com/apidocs/) and [applications documentation](https://www.aircraftspruce.com/apidocs/apps.html) both returned HTTP 403 with `403 Access Denied. Login Required`. The web browsing tool could not retrieve either page either.
- Searches restricted to Aircraft Spruce's domain did not locate accessible API reference material describing catalog authentication, order creation, shipment retrieval, cancellations, rate limits, or testing environments. This is a discovery limitation, not evidence that those capabilities do not exist.
- The public [catalog description](https://www.aircraftspruce.com/catalog/stpages/sprucecatalog.php) describes a downloadable PDF with links to website product details, pricing, stock, and ordering. These are website capabilities; the page does not establish equivalent API capabilities.

### What remains unverified

| Capability                            | Evidence needed                                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Product CSV download                  | Successful authenticated response and downloaded CSV headers; exact request method and encoding |
| Product price and availability lookup | Endpoint contract, price currency, units, stock semantics, and freshness                        |
| Order submission                      | Documented request and response, account permissions, payment handling, duplicate prevention    |
| Order and shipment synchronization    | Retrieval endpoints or webhooks, line identifiers, partial shipment/backorder semantics         |
| Order changes and cancellation        | Vendor-supported operations and confirmation rules                                              |
| Operational limits                    | Rate limits, download refresh cadence, expiry timezone, sandbox availability                    |

The catalog response example suggests a temporary CSV download URL, but this public-source review did not independently verify that example; the products endpoint section above records the authenticated result.

### Integration implication

Design proposal: use any verified product catalog to populate a vendor catalog and map supplier SKUs to internal parts. Preserve the existing physical receipt step as the action that increases inventory. Do not implement automatic ordering or assume shipment/cancellation support until authenticated documentation or vendor confirmation establishes the relevant contract.

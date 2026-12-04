# Work order costs

[User guide](Home.md)

Each work order keeps its own cost record: **Labor**, **Parts** and **Other**.
The **Costs** screen then adds them up by aircraft. Needs a connection.

| Cost      | Where it comes from                              | Who can add it                              |
| --------- | ------------------------------------------------ | ------------------------------------------- |
| **Labor** | **Add labor**: hours, technician, rate           | Mechanics and Flight Program administrators |
| **Parts** | Parts issued to the order from a request         | Automatic when stock is issued              |
| **Other** | **Add cost**: amount, description, date          | Flight Program administrators               |
| Rates     | The default labor rate, or one typed on the line | Flight Program administrators               |

## Track costs on a work order

**What this is for.** You see what a job cost: time, parts and everything
else, without a spreadsheet.

**Example.** Alex Morgan finished the oil change on WO-2026-0001. It took 2.5
hours, and Alex bought shop supplies for 40 dollars. The 4 oil filters were
already issued to the order.

1. Choose **Maintain → Work orders**, then **Details** on **WO-2026-0001**.
2. Scroll to **Costs**.
3. Under **Labor**, check the **Date** and **Technician**. Enter **Hours**
   2.5, and a **Rate per hour (USD)** of 95. Leave the rate blank to use the
   program's default.
4. Choose **Add labor**.
5. Under **Other costs**, enter **Amount (USD)** 40 and **Description** "Shop
   supplies", then choose **Add cost**.

![The Costs section of work order WO-2026-0001](images/office-wo-costs.png)

**What you'll see.** The four tiles at the top of **Costs** add up: Labor
$237.50, Parts $74.00, Other $40.00, Total $351.50. The **Parts issued**
table lists 4 × DEMO-1001 at $18.50, the price recorded when the filters
were issued. Each labor and other line has a bin icon to remove it.

**If something goes wrong**

- **Parts issued** says "No stock has been issued to this work order through
  parts requests." Issue the parts from the request first. See
  [Issue parts to a work order](Inventory-and-Parts-Requests.md#issue-parts-to-a-work-order).
- A part shows **No unit cost**: the stock had no cost when it was issued.
  Type a price in the box next to it and choose **Set**. It then reads
  "Manual".
- You do not see **Add cost**: only Flight Program administrators can add
  other costs and see rates.
- Hours are refused: use decimal hours with up to two places, such as 1.5.

The default labor rate is in [Settings](Settings.md#flight-program). A new
rate does not change labor already recorded.

## Read the cost report

Flight Program administrators only.

1. Choose **Costs** in the menu. The page says "The cost report needs a
   connection." when you are offline.
2. Choose the aircraft and a period: **This year**, **Last 12 months** or
   **Custom range**.
3. Read **Labor**, **Parts**, **Other** and **Total**, with cost per flight
   hour.
4. Under **Annual budget**, enter the year's budget and choose **Save
   budget**.
5. Choose **Export CSV** to save the figures. Below the Total row, after a
   blank row, the file names the records time zone and lists its changes.

![The Costs report for N206DF](images/office-costs-report.png)

**What you'll see.** The same totals as on the work order, a chart of
spending by month and a breakdown by category. Parts are priced at the
amount recorded at each issue.

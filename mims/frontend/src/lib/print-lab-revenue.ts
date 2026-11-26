import { printReceiptHtml } from './print-receipt';
import type { LabRevenueReport } from '@/hooks/use-lab-revenue';

/**
 * Print the lab revenue report.
 *
 * The document is built from scratch rather than printing the screen: the page
 * it sits on carries stats cards, filters and the approved-reports list, and
 * the print is meant to be the report and nothing else — no chart, no bar, no
 * navigation. Building the page means none of that can leak in later either,
 * whichever way the screen around it changes.
 */

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Plain grouped digits — the printer is not always given a currency glyph. */
const money = (value: number) =>
  new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    value || 0,
  );

/** Karachi time, so a report run at 1am is not dated to yesterday. */
const prettyDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const periodLabel = (range: LabRevenueReport['range']) => {
  if (!range.start || !range.end) return 'All dates';

  const from = prettyDate(range.start);
  const to = prettyDate(range.end);
  return from === to ? from : `${from} – ${to}`;
};

/** DD/MM/YYYY, HH:mm in Karachi time. */
const prettyDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

/**
 * A registration staff member's own day: how many lab orders they created
 * today and what they came to. The report is already theirs alone and already
 * today's — the server decides both — so this prints its totals and nothing
 * else. Dates are the server's, never the desk PC's.
 */
export function printLabStaffDailySummary(
  report: LabRevenueReport,
  hospitalName: string | null | undefined,
  staffName: string | null | undefined,
) {
  const html = `
    <html>
      <head>
        <title>Lab Daily Summary</title>
        <style>
          @page { size: A4; margin: 1.5cm; }
          body { font-family: Arial, Helvetica, sans-serif; font-size: 12pt; color: #000; margin: 0; }
          h1 { font-size: 15pt; margin: 0 0 2px; }
          .meta { font-size: 10pt; margin-bottom: 14px; }
          table { border-collapse: collapse; min-width: 9cm; }
          td { padding: 5px 8px; border-bottom: 1px solid #000; }
          td.num { text-align: right; font-weight: bold; }
          tr.total td { border-top: 2px solid #000; border-bottom: 2px double #000; font-size: 13pt; }
        </style>
      </head>
      <body>
        <h1>${escapeHtml(hospitalName || 'Lab Daily Summary')}</h1>
        <div class="meta">
          ${hospitalName ? 'Lab Daily Summary &nbsp;|&nbsp; ' : ''}Printed: ${escapeHtml(prettyDateTime(report.generatedAt))}
        </div>
        <table>
          <tbody>
            <tr><td>Staff</td><td class="num">${escapeHtml(staffName || '')}</td></tr>
            <tr><td>Date</td><td class="num">${escapeHtml(periodLabel(report.range))}</td></tr>
            <tr><td>Lab orders</td><td class="num">${report.totalQuantity}</td></tr>
            <tr class="total"><td>Total amount (Rs.)</td><td class="num">${money(report.grandTotal)}</td></tr>
          </tbody>
        </table>
      </body>
    </html>
  `;

  printReceiptHtml(html);
}

/**
 * Every test line of the report in one list, highest total first. The rows
 * are the server's own lines, only taken out of their categories.
 */
export function flatLabRevenueTests(report: LabRevenueReport) {
  return report.categories
    .flatMap((category) => category.tests)
    .sort((a, b) => b.total - a.total || a.testName.localeCompare(b.testName));
}

function flatTestRows(report: LabRevenueReport) {
  return flatLabRevenueTests(report)
    .map(
      (test) => `
        <tr>
          <td>${escapeHtml(test.testName)}</td>
          <td class="num">${test.quantity}</td>
          <td class="num">${money(test.unitPrice)}</td>
          <td class="num">${money(test.total)}</td>
        </tr>`,
    )
    .join('');
}

export function printLabRevenueReport(
  report: LabRevenueReport,
  hospitalName: string | null | undefined,
  departmentName?: string | null,
  /** False prints every test in one list, without category headings. */
  groupByCategory = true,
) {
  const categoryBlocks = !groupByCategory
    ? flatTestRows(report)
    : report.categories
    .map(
      (category) => `
        <tr class="category">
          <td colspan="4">${escapeHtml(category.category)}</td>
        </tr>
        ${category.tests
          .map(
            (test) => `
        <tr>
          <td class="indent">${escapeHtml(test.testName)}</td>
          <td class="num">${test.quantity}</td>
          <td class="num">${money(test.unitPrice)}</td>
          <td class="num">${money(test.total)}</td>
        </tr>`,
          )
          .join('')}
        <tr class="subtotal">
          <td>${escapeHtml(category.category)} subtotal</td>
          <td class="num">${category.quantity}</td>
          <td></td>
          <td class="num">${money(category.subtotal)}</td>
        </tr>`,
    )
    .join('');

  const resourceRows = report.resources
    .map(
      (resource) => `
        <tr>
          <td>${escapeHtml(resource.resourceName)}</td>
          <td class="num">${resource.tests}</td>
          <td class="num">${money(resource.amount)}</td>
        </tr>`,
    )
    .join('');

  const html = `
    <html>
      <head>
        <title>Lab Revenue</title>
        <style>
          @page { size: A4; margin: 1.5cm; }
          /* Deliberately tight. This sheet is a long list of test lines, and
             the desk reads it as a table rather than a letter — loose leading
             here costs a page. The registration report print is spaced wider
             on purpose; the two are not meant to match. */
          body {
            font-family: Arial, Helvetica, sans-serif;
            font-size: 11pt;
            line-height: 1.2;
            color: #000;
            margin: 0;
          }
          h1 { font-size: 14pt; margin: 0 0 2px; }
          h2 { font-size: 12pt; margin: 14px 0 5px; }
          .meta { font-size: 10pt; margin-bottom: 10px; }
          table { width: 100%; border-collapse: collapse; }
          th, td { padding: 2px 6px; text-align: left; line-height: 1.2; }
          th {
            border-bottom: 1.5px solid #000;
            font-size: 10pt;
            text-transform: uppercase;
            padding-bottom: 4px;
          }
          .num { text-align: right; }
          .indent { padding-left: 18px; }
          tr.category td {
            padding-top: 8px;
            padding-bottom: 3px;
            font-weight: bold;
            text-transform: uppercase;
            font-size: 10pt;
          }
          tr.subtotal td {
            border-top: 1px solid #000;
            border-bottom: 1px solid #000;
            font-weight: bold;
            padding-top: 3px;
            padding-bottom: 3px;
          }
          tr.grand td {
            border-top: 2px solid #000;
            border-bottom: 2px double #000;
            font-weight: bold;
            font-size: 12pt;
            padding-top: 6px;
            padding-bottom: 6px;
          }
          tr { page-break-inside: avoid; }
          .empty { padding: 16px 0; font-style: italic; }
        </style>
      </head>
      <body>
        <h1>${hospitalName ? escapeHtml(hospitalName) : 'Lab Revenue Report'}</h1>
        <div class="meta">
          ${hospitalName ? 'Lab Revenue Report &nbsp;|&nbsp; ' : ''}${departmentName ? `Department: ${escapeHtml(departmentName)} &nbsp;|&nbsp; ` : ''}Period: ${escapeHtml(periodLabel(report.range))}
          &nbsp;|&nbsp; Printed: ${escapeHtml(prettyDate(new Date().toISOString()))}
        </div>

        ${
          report.categories.length === 0
            ? '<p class="empty">No lab tests were created in this period.</p>'
            : `<table>
          <thead>
            <tr>
              <th>Test Name</th>
              <th class="num">Quantity</th>
              <th class="num">Test Price</th>
              <th class="num">Total Price</th>
            </tr>
          </thead>
          <tbody>
            ${categoryBlocks}
            <tr class="grand">
              <td>GRAND TOTAL</td>
              <td class="num">${report.totalQuantity}</td>
              <td></td>
              <td class="num">${money(report.grandTotal)}</td>
            </tr>
          </tbody>
        </table>`
        }

        <h2>Tests by Resource</h2>
        ${
          report.resources.length === 0
            ? '<p class="empty">No tests were created in this period.</p>'
            : `<table>
          <thead>
            <tr>
              <th>Resource</th>
              <th class="num">Tests Created</th>
              <th class="num">Total Amount</th>
            </tr>
          </thead>
          <tbody>
            ${resourceRows}
            <tr class="subtotal">
              <td>Total</td>
              <td class="num">${report.totalQuantity}</td>
              <td class="num">${money(report.grandTotal)}</td>
            </tr>
          </tbody>
        </table>`
        }
      </body>
    </html>
  `;

  printReceiptHtml(html);
}

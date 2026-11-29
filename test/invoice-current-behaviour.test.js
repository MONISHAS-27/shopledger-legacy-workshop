'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');

var coupons = require('../lib/coupons');
var invoice = require('../lib/invoice');
var pricing = require('../lib/pricing');
var reports = require('../lib/reports');

// Mirrors the line item snapshot created by routes/orders.js: HSN is stored,
// while gstRate is not. All data here is in memory; no store module is used.
function makeOrder(coupon, price) {
  return {
    id: 42,
    date: '29/11/2026',
    customer: 'In-memory customer',
    status: 'completed',
    coupon: coupon,
    items: [{
      id: 1,
      sku: 'RICE-1',
      name: 'Rice',
      hsn: '1006',
      price: price,
      qty: 1
    }]
  };
}

function makeBilledOrder(coupon, price) {
  var order = makeOrder(coupon, price);
  var totals = pricing.computeTotals(order.items, order.coupon);
  order.subtotal = totals.subtotal;
  order.discount = totals.discount;
  order.tax = totals.tax;
  order.total = totals.total;
  return order;
}

test('invoice figures match the amount charged and HSN GST for an order', function () {
  var order = makeBilledOrder('SAVE10', 640);
  var billed = pricing.computeTotals(order.items, order.coupon, order.discount);
  var figures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    subtotal: figures.subtotal,
    discount: figures.discount,
    tax: figures.tax,
    cgst: figures.cgst,
    sgst: figures.sgst,
    total: figures.total
  }, {
    subtotal: billed.subtotal,
    discount: billed.discount,
    tax: billed.tax,
    cgst: billed.cgst,
    sgst: billed.sgst,
    total: billed.total
  });
  assert.equal(figures.rows[0].gstPercent, billed.lines[0].gstPercent);
  assert.equal(figures.rows[0].lineTax, billed.lines[0].tax);
});

test('CURRENT BEHAVIOUR: order pricing applies the HSN rate after the capped coupon discount', function () {
  var order = makeOrder('SAVE10', 3000);
  var totals = pricing.computeTotals(order.items, order.coupon);

  assert.deepEqual({
    subtotal: totals.subtotal,
    discount: totals.discount,
    taxable: totals.taxable,
    tax: totals.tax,
    cgst: totals.cgst,
    sgst: totals.sgst,
    total: totals.total
  }, {
    subtotal: 3000,
    discount: 150,
    taxable: 2850,
    tax: 142.5,
    cgst: 71.25,
    sgst: 71.25,
    total: 2992.5
  });
});

test('invoice uses the same HSN GST rate and capped pre-tax coupon discount as order pricing', function () {
  var order = makeBilledOrder('SAVE10', 3000);
  var billed = pricing.computeTotals(order.items, order.coupon, order.discount);
  var figures = invoice.computeInvoiceFigures(order);

  assert.equal(figures.rows[0].gstPercent, billed.lines[0].gstPercent);
  assert.equal(figures.tax, billed.tax);
  assert.equal(figures.discount, billed.discount);
  assert.equal(figures.total, billed.total);
});

test('GST reconciliation reports a match when invoice and order pricing use the same calculations', function () {
  var order = makeBilledOrder('SAVE10', 3000);

  var result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.totalDelta, 0);
  assert.equal(result.rows[0].ledgerTax, 142.5);
  assert.equal(result.rows[0].invoiceTax, 142.5);
  assert.equal(result.rows[0].invoiceTotal, 2992.5);
  assert.equal(result.rows[0].matched, true);
});

test('invoice preserves the billed discount for a historical order whose coupon is now expired', function () {
  var order = makeOrder('DIWALI20', 1000);
  order.subtotal = 1000;
  order.discount = 200;
  order.tax = 40;
  order.total = 840;
  var validation = coupons.validate(order.coupon, 1000);
  var figures = invoice.computeInvoiceFigures(order);

  assert.equal(validation.valid, false);
  assert.match(validation.error, /expired/);
  assert.equal(figures.discount, 200);
  assert.equal(figures.tax, 40);
  assert.equal(figures.total, 840);
});

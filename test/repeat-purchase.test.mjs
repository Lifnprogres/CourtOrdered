import assert from 'node:assert/strict';
import test from 'node:test';
import { otherUnpaidLine, repeatPurchase } from '../src/course-state-gate.mjs';
import { paidSibling, reusableOrders, stillPayable } from '../src/course-state-enforcement.mjs';
import { publicOrderSummary } from '../order-progress.mjs';
import { clientOrder } from '../src/design/adapters.js';

const course = { id: 'anger-4', title: 'Anger Management', category: 'Anger Management', hours: 4, demo: false, lessons: [{ title: 'One', minutes: 60 }] };
const order = (id, extra = {}) => ({ id, user: 'buyer', course, amount: 400, method: 'stripe', paid: true, index: 0, elapsed: 0, last: 0, ...extra });
const summary = (id, extra) => publicOrderSummary(order(id, extra));

test('a buyer without a paid copy sees no repeat notice', () => {
  assert.equal(repeatPurchase([], 'anger-4', 'TX'), null);
  assert.equal(repeatPurchase([summary('a', { paid: false, courtOrderState: 'TX' })], 'anger-4', 'TX'), null);
  assert.equal(repeatPurchase([summary('a', { courtOrderState: 'TX' })], 'other-course', 'TX'), null);
});

test('the same state opens the course the buyer has; another state is a separate purchase', () => {
  const orders = [summary('tx', { courtOrderState: 'TX' })];
  const same = repeatPurchase(orders, 'anger-4', 'TX');
  assert.equal(same.ownedId, 'tx');
  assert.match(same.lines[0], /for Texas\. You don't need to pay again/);
  const other = repeatPurchase(orders, 'anger-4', 'CA');
  assert.equal(other.ownedId, null);
  assert.match(other.lines.join(' '), /for Texas\..*court order from California.*pay again/);
  assert.match(repeatPurchase(orders, 'anger-4', 'CA', 'es').lines.join(' '), /para Texas\..*orden judicial de California.*Pagarás de nuevo/);
  assert.equal(repeatPurchase(orders, 'anger-4', '').ownedId, null);
});

test('an older copy without a state covers every state, as the server does', () => {
  const orders = [summary('old'), summary('tx', { courtOrderState: 'TX' })];
  assert.equal(repeatPurchase(orders, 'anger-4', 'CA').ownedId, 'old');
});

test('the order list names the court-order state, and a demo never does', () => {
  assert.equal(clientOrder(summary('tx', { courtOrderState: 'TX' })).courtOrderState, 'TX');
  assert.equal('courtOrderState' in summary('old'), false);
  assert.equal('courtOrderState' in summary('demo', { courtOrderState: 'TX', course: { ...course, demo: true } }), false);
});

test('an older copy without a state is opened, and a separate court order goes to support before any payment', () => {
  const old = [summary('old')];
  const line = repeatPurchase(old, 'anger-4', 'CA');
  assert.equal(line.ownedId, 'old');
  assert.match(line.lines[0], /doesn't show a state.*California court order/);
  assert.match(line.lines[1], /California issued you a separate court order, email support@courtordered\.me first/);
  assert.match(repeatPurchase(old, 'anger-4', 'CA', 'es').lines[1], /California emitió una orden judicial aparte.*escribe primero/);
  assert.equal(repeatPurchase([...old, summary('ca', { courtOrderState: 'CA' })], 'anger-4', 'CA').ownedId, 'ca');
});

test('an older copy without a state always counts as a possible duplicate, whatever the request says', () => {
  const orders = { old: order('old'), ca: order('ca', { paid: false, courtOrderState: 'CA', separateOrder: true }) };
  assert.equal(paidSibling(orders, orders.ca).id, 'old');
});

test('a new request continues an unpaid order for the same state, never another state, and never guesses', () => {
  const tx = order('tx', { paid: false, courtOrderState: 'TX' }), one = order('one', { paid: false }), two = order('two', { paid: false });
  const pick = (orders, state) => reusableOrders(orders, state, orders);
  assert.deepEqual(pick([tx], 'CA'), { orders: [], ambiguous: false });
  assert.deepEqual(pick([tx, one], 'CA'), { orders: [one], ambiguous: false });
  assert.deepEqual(pick([tx, one, two], 'TX'), { orders: [tx], ambiguous: false });
  assert.deepEqual(pick([tx, one, two], 'CA'), { orders: [], ambiguous: true });
});

test('several unpaid orders without a state are unclear whichever payment methods they use', () => {
  const card = order('card', { paid: false }), zelle = order('zelle', { paid: false, method: 'zelle' }), paypal = order('paypal', { paid: false, method: 'paypal' });
  assert.equal(reusableOrders([card], 'CA', [card, zelle]).ambiguous, true);
  assert.equal(reusableOrders([zelle], 'CA', [zelle, paypal]).ambiguous, true);
  assert.equal(reusableOrders([], 'CA', [card, zelle]).ambiguous, true);
  assert.deepEqual(reusableOrders([], 'CA', [zelle]), { orders: [], ambiguous: false });
  assert.deepEqual(reusableOrders([card], 'CA', [card]), { orders: [card], ambiguous: false });
});

test('paid, refund-flagged, cancelled and demo orders are not waiting for a payment', () => {
  const unpaid = extra => order('x', { paid: false, ...extra });
  for (const method of ['stripe', 'zelle', 'paypal']) assert.equal(stillPayable(unpaid({ method })), true);
  for (const extra of [{ paid: true }, { refundNeeded: true }, { cancelReason: 'course_state_blocked' }, { method: 'zelle', cancelReason: 'course_state_blocked' },
    { status: 'cancelled' }, { course: { ...course, demo: true } }]) assert.equal(stillPayable(unpaid(extra)), false);
  assert.equal(stillPayable(null), false);
});

test('the form names an unpaid order for another state, and only that', () => {
  const orders = [summary('tx', { paid: false, courtOrderState: 'TX' }), summary('fl', { courtOrderState: 'FL' })];
  assert.match(otherUnpaidLine(orders, 'anger-4', 'CA'), /unpaid order for Texas\./);
  assert.match(otherUnpaidLine(orders, 'anger-4', 'CA', 'es'), /pedido sin pagar para Texas\./);
  assert.equal(otherUnpaidLine(orders, 'anger-4', 'TX'), '');
  assert.equal(otherUnpaidLine(orders, 'anger-4', ''), '');
  assert.equal(otherUnpaidLine([summary('tx', { paid: false, courtOrderState: 'TX', status: 'cancelled', cancelReason: 'course_state_blocked' })], 'anger-4', 'CA'), '');
});

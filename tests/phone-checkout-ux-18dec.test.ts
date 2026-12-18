import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addUnits, putAllBack, putBack, qtyInCart, type CartLineLike } from "../src/lib/cart-lines.ts";
import { kn } from "../src/lib/i18n-kn.ts";

// Client's phone review, 18 Dec 2026 (Bharath, 23 comments on screenshots of the live site).
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// ---------------------------------------------------------------- the three bugs

test("Undo puts the removed line back, in its place, even after the cart has changed", () => {
  const cart: CartLineLike[] = [{ id: "A", qty: 2 }, { id: "B", qty: 17, upcoming: true }, { id: "C", qty: 1 }];
  const after = cart.filter((line) => line.id !== "B");
  assert.deepEqual(putBack(after, cart[1]!, 1), cart, "same quantity, same stock, same place");
  assert.deepEqual(putBack([], cart[1]!, 1), [cart[1]], "also when it was the only line left");
  // Added again by hand before Undo was tapped: what the shopper did last stays.
  const again = [...after, { id: "B", qty: 3 }];
  assert.deepEqual(putBack(again, cart[1]!, 1), again);
  // Clear cart: everything back, with anything added since.
  assert.deepEqual(putAllBack([{ id: "D", qty: 1 }], cart), [...cart, { id: "D", qty: 1 }]);
});

test("each tap on Add to Cart adds one, and stops at the order limit without a false success", () => {
  let cart: CartLineLike[] = [];
  const added: number[] = [];
  for (let tap = 1; tap <= 20; tap += 1) {
    const result = addUnits(cart, "S1", 1, "ready", 18);
    cart = result.cart;
    added.push(result.added);
    assert.equal(result.inCart, Math.min(tap, 18));
    assert.equal(result.limited, tap > 18, `tap ${tap}`);
  }
  assert.equal(added.filter((n) => n === 1).length, 18);
  assert.deepEqual(added.slice(18), [0, 0], "nothing added after 18");
  assert.equal(qtyInCart(cart, "S1", "ready"), 18);
  assert.equal(qtyInCart(cart, "S1", "upcoming"), 0);
  // 5 more when only 3 fit: 3 are added, and the cart never loses bags when stock falls below what it holds.
  assert.deepEqual(addUnits([{ id: "S1", qty: 15 }], "S1", 5, "ready", 18), { cart: [{ id: "S1", qty: 18 }], added: 3, inCart: 18, switched: false, limited: true });
  assert.equal(addUnits([{ id: "S1", qty: 15 }], "S1", 1, "ready", 10).inCart, 15);
  // The other stock starts the line again.
  assert.deepEqual(addUnits([{ id: "S1", qty: 4 }], "S1", 2, "upcoming", 18).cart, [{ id: "S1", qty: 2, upcoming: true }]);
});

test("the screens use them: one notice, Undo from the store, the quantity box follows the cart", () => {
  const store = read("src/lib/store.tsx");
  assert.match(store, /putBack\(/);
  assert.match(store, /putAllBack\(/);
  // The last tap's "Added to cart" goes before this tap's answer is shown.
  assert.match(store, /addToCart: \(id, qty = 1, chosenKind\) => \{\n[^\n]*\n\s+clearCustomerNotifications\(\);/);
  const cart = read("src/routes/cart.tsx");
  assert.doesNotMatch(cart, /const undo = \(\) => addToCart/, "Undo is not a second Add");
  const page = read("src/routes/product.$id.tsx");
  assert.match(page, /if \(result\.told\) return;/, "no success message when the limit message was shown");
  assert.match(read("src/components/site/AddToCartPicker.tsx"), /if \(result\.told\) return;/);
  assert.match(page, /data-in-cart=\{inCart\}/);
});

// ---------------------------------------------------------------- checkout

test("checkout: address and pickup, then review, then payment", () => {
  const checkout = read("src/routes/checkout.tsx");
  assert.match(checkout, /const STEP = \{ address: 0, review: 1, payment: 2, pay: 3 \} as const;/);
  assert.match(checkout, /\[canDeliver \? "Address & delivery" : "Address & pickup", "Review", "Payment"\]/);
  assert.ok(checkout.indexOf("{step === STEP.review && (") < checkout.indexOf("{step === STEP.payment && ("));
  // One pickup card: the old pair (option card + "Pick up your order from") is gone.
  assert.doesNotMatch(checkout, /<PickupPointCard/);
  assert.equal((checkout.match(/<PickupSummaryCard /g) ?? []).length, 2, "address step and Review");
  // The address, the pickup and the bill each have a box on Review.
  const review = checkout.slice(checkout.indexOf("{step === STEP.review && ("), checkout.indexOf("{step === STEP.payment && ("));
  for (const piece of ["{addressStrip}", "<PickupSummaryCard pin={pickupPin}", 'data-bill-card=""', 'data-coupon=""', 'id="preorder-tick"']) assert.ok(review.includes(piece), piece);
  // Payment: the UPI apps' marks and one short line each.
  const payment = checkout.slice(checkout.indexOf("{step === STEP.payment && ("), checkout.indexOf("{step === STEP.pay && ("));
  assert.match(payment, /<UpiMarksRow \/>/);
  assert.doesNotMatch(payment, /Scan the QR|within 1 hour/, "no essay");
  assert.match(checkout, /Already|reuseTransfer/, "an earlier transfer is still pointed out");
  // No address on the pay page.
  assert.doesNotMatch(checkout, /heldAddress|Address on this checkout/);
});

test("the order is placed from Payment only, with the GST details and the pre-order tick checked again", () => {
  const checkout = read("src/routes/checkout.tsx");
  const next = checkout.slice(checkout.indexOf("const goNext = async"), checkout.indexOf("const saveAddress = async"));
  const place = next.indexOf("placeOrder({");
  assert.ok(place > next.indexOf("if (step === STEP.payment) {"));
  assert.ok(next.indexOf("gstBillProblem(") < place && next.indexOf("preorderText.needsTick(") < place);
  assert.match(next, /if \(step === STEP\.review \|\| step === STEP\.payment\) \{/);
});

test("pay page: what to copy first, the steps in a pop-up, the phone's own QR last", () => {
  const held = read("src/components/site/HeldCheckoutPay.tsx");
  const pay = held.slice(held.indexOf("<UpiIdPay primary "));
  assert.ok(pay.indexOf("<UpiUtrForm ") < pay.indexOf("QR code, to pay from another phone"), "UPI ID, UTR, then the QR on a phone");
  assert.ok(pay.indexOf("<UpiUtrForm ") < pay.indexOf("<UpiAppButtons "));
  const box = read("src/components/site/UpiIdPay.tsx");
  assert.match(box, /<HowToPayUpi payeeName=\{payeeName\} amount=\{amount\} \/>/);
  assert.match(box, /<DialogTitle[^>]*>How to pay by UPI<\/DialogTitle>/);
  assert.match(box, /note=\{payeeName\}/, "the name to check is still on the page");
});

test("a cancelled order shows no UTR box, on the pay page and in My Orders", () => {
  const held = read("src/components/site/HeldCheckoutPay.tsx");
  const dropped = held.slice(held.indexOf('if (view === "dropped" && row?.status !== "submitted"'), held.indexOf("const placedAt ="));
  assert.match(dropped, /Order cancelled/);
  assert.match(dropped, /<ReorderButton /);
  assert.doesNotMatch(dropped, /UtrForm/);
  assert.match(dropped, /!moneyCame && !unchecked && !closed/, "money that reached us is never called nothing due");
  const orders = read("src/routes/account.orders.tsx");
  const cancelled = orders.indexOf('hold.outcome === "dropped" && !settled && !hold.moneySeenAt');
  assert.ok(cancelled > 0 && cancelled < orders.indexOf("<SendUtrForm "));
});

// ---------------------------------------------------------------- login and chat

test("Login | Sign up side by side; Email | Phone; the OTP is promised under the box", () => {
  const card = read("src/components/site/AuthCard.tsx");
  assert.match(card, />Login<\/Link>\n\s+<Link to="\/register"[^\n]*>Sign up<\/Link>/);
  assert.match(read("src/routes/login.tsx"), /<CustomerAuthTabs current="login" search=\{\{ next, productId \}\} \/>/);
  assert.match(read("src/routes/register.tsx"), /<CustomerAuthTabs current="signup" search=\{\{ next, productId \}\} \/>/);
  const form = read("src/components/site/OtpForm.tsx");
  assert.match(form, /label: "Email", icon: Mail/);
  assert.match(form, /label: "Phone", icon: Smartphone/);
  assert.doesNotMatch(form, /label: "(Email|Phone) OTP"/);
  assert.match(form, /We will send an OTP by SMS to this number to log you in\./);
  assert.match(form, /This OTP is from Grain Bazar\./);
  assert.match(read("src/routes/register.tsx"), /purpose="verify"/);
});

test("a minimised chat keeps what was typed and does not mark new messages as read", () => {
  const launcher = read("src/components/chat/ChatLauncher.tsx");
  assert.match(launcher, /\{view !== "closed" && \(/, "still on the page when minimised");
  assert.match(launcher, /hidden=\{!open\}/);
  assert.match(launcher, /data-chat-minimised=""/);
  assert.match(read("src/components/chat/ChatPanel.tsx"), /document\.hidden \|\| hidden\) return;/);
});

test("Kannada for the new words", () => {
  for (const text of ["Address & pickup", "Sign up", "How to pay?", "Pay with any UPI app", "Exact amount", "You pay nothing.", "Minimise chat", "Directions",
    "{0} in your cart", "Maximum {0} per order reached", "Your cart already has {0}.", "Bank transfer ({0})", "Pay from any UPI app", "Pay {0}",
    "We will send an OTP to this email to verify it.", "This OTP is from Grain Bazar. The SMS may come from another sender name, such as DASHTO."]) assert.ok(kn[text], text);
});

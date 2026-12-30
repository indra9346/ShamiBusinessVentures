/*
 * The customer's "How to order and pay" video (13 Nov 2026), English and Kannada, 720x1280 MP4 with a poster frame.
 * The files live in the live project's public "ad-media" bucket under tutorials/, so they play the same in every build
 * (the local demo too). To replace a video, upload it under a new date and change TUTORIAL_VERSION.
 */
export type TutorialLanguage = "en" | "kn";

const TUTORIAL_BASE = "https://ppziinqjxqpxpmudinfd.supabase.co/storage/v1/object/public/ad-media/tutorials";

/** 30 Dec 2026: filmed again on the new screens. A new video gets a new date, so phones do not play a saved old copy. */
const TUTORIAL_VERSION = "2026-12-30";

export function tutorialVideo(lang: TutorialLanguage): { src: string; poster: string } {
  const name = `how-to-order-${lang === "kn" ? "kn" : "en"}-${TUTORIAL_VERSION}`;
  return { src: `${TUTORIAL_BASE}/${name}.mp4`, poster: `${TUTORIAL_BASE}/${name}.jpg` };
}

/** The video's steps as text, for customers who can't play it (Kannada in i18n-kn.ts). */
export const HOW_TO_ORDER_STEPS = [
  "Sign in with your mobile number and the OTP you get by SMS.",
  "Open the shop, tap Add, choose the number of bags and tap Add to cart.",
  "Tap Cart, check your items, tap Proceed to Checkout, and save your address once.",
  "Choose how to pay: below ₹1 lakh UPI or NEFT; from ₹1 lakh NEFT; from ₹2 lakh NEFT or RTGS.",
  "Pay within the time shown: copy our UPI ID and pay exactly the amount shown, or open your UPI app or the QR code there.",
  "Open the payment receipt in your UPI app and find the 12-digit UPI reference number (UTR).",
  "Come back, type the UTR, tap Send UTR, check the number and tap Yes, send it. Do not pay again while we check it.",
  "Your order is placed. We tell you when the payment is confirmed and when it is ready to collect. Follow it in My Orders.",
] as const;

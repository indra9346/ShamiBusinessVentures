// Lorries 151 and 169 as Zoho holds them (client, 14 Dec 2026, from the office's lorry book photos), shared by the
// register and side-by-side tests.
import { docFromZoho, type GstDoc } from "../src/lib/gst.ts";
import { billFromZoho, paymentReceivedFromZoho, poFromZoho } from "../src/lib/purchase-orders.ts";

// Client, 14 Dec 2026, with the office's lorry book. Lorry 151 as Zoho holds it: PO-1111260151 (JAYESH TRADERS,
// 370 qtl sugar at ₹4,995), paid PM-216 in cash on 11/11; sold on INV-1111260151 (sales order SO-11112600151) to
// VRISHABH TRADERS, who paid ₹19,38,618 on 16/11 and kept ₹1,940 TDS: start 11/11, due 16/11, end 16/11, profit 0.
export const po151 = poFromZoho({
  purchaseorder_id: "po151", purchaseorder_number: "PO-1111260151", date: "2026-11-11", status: "billed", vendor_id: "v-jayesh", vendor_name: "JAYESH TRADERS",
  gst_no: "29AACFJ3252H1ZF", gst_treatment: "business_gst", location_name: "Head Office", payment_terms: 0, payment_terms_label: "Due on Receipt",
  sub_total: 1848150, tax_total: 92407.5, total: 1940558, roundoff_value: 0.5, created_time: "2026-11-11T21:40:10+0530", last_modified_time: "2026-11-11T21:45:00+0530",
  line_items: [{ name: "Sugar", hsn_or_sac: "17011490", quantity: 370, unit: "qtl", rate: 4995, item_total: 1848150,
    line_item_taxes: [{ tax_name: "CGST2.5 (2.5%)", tax_amount: 46203.75 }, { tax_name: "SGST2.5 (2.5%)", tax_amount: 46203.75 }] }],
  taxes: [{ tax_name: "CGST2.5", tax_amount: 46203.75 }, { tax_name: "SGST2.5", tax_amount: 46203.75 }],
  bills: [{ bill_id: "bill151", bill_number: "JT/151", status: "paid", date: "2026-11-11", due_date: "2026-11-11", total: 1940558, balance: 0 }],
});
export const bill151 = billFromZoho({
  bill_id: "bill151", bill_number: "JT/151", date: "2026-11-11", due_date: "2026-11-11", status: "paid", vendor_id: "v-jayesh", vendor_name: "JAYESH TRADERS",
  total: 1940558, balance: 0, purchaseorder_ids: ["po151"], created_time: "2026-11-11T21:50:00+0530", last_modified_time: "2026-11-11T22:00:00+0530",
  payments: [{ payment_id: "pm216", payment_number: "PM-216", date: "2026-11-11", amount: 1940558, payment_mode: "Cash", reference_number: "SBINR52026111149918748",
    paid_through_account_name: "SBI BGM - 46818" }],
});
export const inv151 = { ...docFromZoho({
  invoice_id: "3579709000003639068", invoice_number: "INV-1111260151", date: "2026-11-11", due_date: "2026-11-16", status: "paid", customer_id: "3579709000000047061",
  customer_name: "VRISHABH TRADERS", reference_number: "SO-11112600151", salesorder_number: "SO-11112600151", place_of_supply: "KA", gst_no: "29ACTPH5761Q1ZI",
  gst_treatment: "business_gst", sub_total: 1848150, tax_total: 92407.5, total: 1940558, balance: 0, roundoff_value: 0.5, tax_amount_withheld: 1940,
  last_payment_date: "2026-11-16", created_time: "2026-11-11T22:52:51+0530", last_modified_time: "2026-11-16T16:50:58+0530", location_name: "Head Office",
  taxes: [{ tax_name: "CGST2.5", tax_amount: 46203.75 }, { tax_name: "SGST2.5", tax_amount: 46203.75 }],
  line_items: [{ name: "Sugar", quantity: 370, rate: 4995, item_total: 1848150, hsn_or_sac: "17011490" }],
}, "invoice") } as GstDoc;
// Zoho's own Payments Received row for it (PR-254).
export const pr254 = paymentReceivedFromZoho({
  payment_id: "3579709000003725105", payment_number: "PR-254", invoice_numbers: "INV-1111260151", date: "2026-11-16", payment_mode: "Bank Transfer",
  payment_mode_formatted: "Bank Transfer", amount: 1938618, unused_amount: 0, account_name: "SBI BGM - 46818", reference_number: "INDBR22026111600863753",
  location_name: "Head Office", customer_id: "3579709000000047061", customer_name: "VRISHABH TRADERS", created_time: "2026-11-16T16:50:58+0530",
  last_modified_time: "2026-11-16T16:50:58+0530", tax_amount_withheld: 1940,
});

// Lorry 169 (the PO-0912260169 page): 150 qtl at ₹5,045, Zoho withheld ₹756.75 TDS (0.1% above ₹10 crore turnover),
// paid ₹7,93,831 (PM-243, RTGS); sold on INV-0912260169 for ₹7,95,376: profit ₹7,95,376 − ₹7,94,587.75 = ₹788.25.
export const po169 = poFromZoho({
  purchaseorder_id: "po169", purchaseorder_number: "PO-0912260169", date: "2026-12-09", status: "billed", vendor_id: "v-vrishabh", vendor_name: "VRISHABH TRADERS",
  payment_terms: 5, sub_total: 756750, tax_total: 37837.5, total: 793831, tds_amount: 756.75, tds_tax_name: "0.1% on Purchases Above 10CR Turnover",
  line_items: [{ name: "Sugar", quantity: 150, rate: 5045, item_total: 756750 }], taxes: [{ tax_name: "CGST2.5", tax_amount: 18918.75 }, { tax_name: "SGST2.5", tax_amount: 18918.75 }],
  created_time: "2026-12-09T11:02:00+0530", last_modified_time: "2026-12-09T11:30:00+0530",
});
export const inv169 = { ...docFromZoho({
  invoice_id: "i169", invoice_number: "INV-0912260169", date: "2026-12-09", due_date: "2026-12-14", status: "sent", customer_id: "c-allday", customer_name: "ALL DAY SUPER MARKET",
  reference_number: "SO-09122600169", sub_total: 757500, tax_total: 37875, total: 795376, balance: 795376, roundoff_value: 1, last_modified_time: "2026-12-09T12:00:00+0530",
  taxes: [{ tax_name: "CGST2.5", tax_amount: 18937.5 }, { tax_name: "SGST2.5", tax_amount: 18937.5 }],
}, "invoice") } as GstDoc;


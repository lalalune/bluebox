import { createHmac } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export const FAKE_STRIPE_KEY = "fake-stripe-key";
export const FAKE_WEBHOOK_SECRET = "fake-webhook-secret";

export const FAKE_PRICES = {
  STRIPE_PRICE_LINK_MONTHLY: "price_link",
  STRIPE_PRICE_STARTER_MONTHLY: "price_starter",
  STRIPE_PRICE_CREATOR_MONTHLY: "price_creator",
  STRIPE_PRICE_STUDIO_MONTHLY: "price_studio",
  STRIPE_PRICE_TOPUP_10: "price_topup10",
  STRIPE_PRICE_TOPUP_25: "price_topup25",
} as const;

const MONTH = 30 * 86_400;
const TAX_PERCENT = 20;

interface Thing {
  readonly id: string;
  readonly object: string;
  readonly created: number;
  readonly [field: string]: unknown;
}

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

export interface StripeMessage {
  readonly id: string;
  readonly object: "event";
  readonly api_version: string;
  readonly created: number;
  readonly type: string;
  readonly livemode: false;
  readonly pending_webhooks: number;
  readonly data: { readonly object: Thing };
  readonly request: { readonly id: null; readonly idempotency_key: null };
}

interface PayOptions {
  readonly currency?: string;
  readonly perDollar?: number;
  readonly discount?: number;
  readonly fromBalance?: number;
  readonly later?: boolean;
}

class NoSuchThing extends Error {}

function refuse(status: number, code: string, message: string): Answer {
  return { status, body: { error: { type: "invalid_request_error", code, message } } };
}

const SHORTEST_ORDER_SECONDS = 1_800;
const LONGEST_ORDER_SECONDS = 86_400;

const ALLOWED_FIELDS: Readonly<Record<string, RegExp>> = {
  "POST /v1/customers": /^(email|metadata\[\w+\])$/,
  "GET /v1/products": /^(active|limit|starting_after)$/,
  "POST /v1/products": /^(name|description|metadata\[bluebox\])$/,
  "GET /v1/prices": /^(active|product|limit|starting_after)$/,
  "POST /v1/prices": /^(product|currency|unit_amount|recurring\[interval\])$/,
  "GET /v1/prices/:id": /^$/,
  "GET /v1/webhook_endpoints": /^(limit|starting_after)$/,
  "POST /v1/webhook_endpoints": /^(url|description|api_version|enabled_events\[\d+\])$/,
  "POST /v1/checkout/sessions":
    /^(mode|customer|client_reference_id|line_items\[0\]\[(price|quantity)\]|success_url|cancel_url|expires_at|managed_payments\[enabled\])$/,
  "GET /v1/checkout/sessions": /^(customer|status|payment_intent|subscription|limit|starting_after|expand\[\])$/,
  "GET /v1/checkout/sessions/:id": /^expand\[\]$/,
  "POST /v1/checkout/sessions/:id/expire": /^$/,
  "GET /v1/payment_intents": /^(created\[(gte|lte)\]|customer|limit|starting_after|expand\[\])$/,
  "GET /v1/payment_intents/:id": /^expand\[\]$/,
  "GET /v1/invoice_payments": /^(invoice|payment\[(type|payment_intent)\]|limit|starting_after)$/,
  "GET /v1/invoices/:id": /^expand\[\]$/,
  "GET /v1/disputes": /^(payment_intent|created\[(gte|lte)\]|limit|starting_after)$/,
  "GET /v1/refunds": /^(payment_intent|created\[(gte|lte)\]|limit|starting_after)$/,
  "GET /v1/subscriptions": /^(customer|status|limit|starting_after)$/,
  "GET /v1/subscriptions/:id": /^$/,
  "DELETE /v1/subscriptions/:id": /^$/,
  "POST /v1/subscriptions/:id": /^cancel_at_period_end$/,
  "POST /v1/billing_portal/configurations":
    /^features\[(customer_update|invoice_history|payment_method_update|subscription_cancel)\](\[(enabled|mode)\]|\[allowed_updates\]\[\d\])$/,
  "POST /v1/billing_portal/sessions": /^(customer|configuration|return_url)$/,
};

export class FakeStripe {
  key = FAKE_STRIPE_KEY;
  readonly calls: string[] = [];
  address = "";
  checkoutPage = "https://checkout.stripe.com/c/pay/";
  portalPage = "https://billing.stripe.com/p/session/";
  down = false;
  cutAfter: string | undefined;
  secondsAgo = 0;

  private slowRoute: string | undefined;
  private slowAnswer: Promise<void> | undefined;
  private slowAsked: () => void = () => undefined;
  private readonly things = new Map<string, Thing>();
  private readonly once = new Map<string, { readonly question: string; readonly answer: Answer }>();
  private counter = 0;
  private readonly server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const answer = this.answer(request, Buffer.concat(chunks).toString("utf8"));
      if (this.cutAfter !== undefined && this.calls.at(-1) === this.cutAfter) {
        this.cutAfter = undefined;
        request.socket.destroy();
        return;
      }
      const send = () => {
        response.writeHead(answer.status, { "content-type": "application/json" });
        response.end(JSON.stringify(answer.body));
      };
      const wait = this.calls.at(-1) === this.slowRoute ? this.slowAnswer : undefined;
      if (wait === undefined) {
        send();
      } else {
        this.slowRoute = undefined;
        void wait.then(send);
        this.slowAsked();
      }
    });
  });

  constructor() {
    this.addPrice("price_link", 500, true);
    this.addPrice("price_starter", 900, true);
    this.addPrice("price_creator", 1900, true);
    this.addPrice("price_studio", 3900, true);
    this.addPrice("price_topup10", 1000, false);
    this.addPrice("price_topup25", 2500, false);
    this.addPrice("price_elsewhere", 2000, false);
  }

  async start(port = 0): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(port, "127.0.0.1", resolve));
    this.address = `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  keepWaiting(route: string): { readonly asked: Promise<void>; readonly answer: () => void } {
    let answer: () => void = () => undefined;
    this.slowRoute = route;
    this.slowAnswer = new Promise((resolve) => (answer = resolve));
    const asked = new Promise<void>((resolve) => (this.slowAsked = resolve));
    return { asked, answer: () => answer() };
  }

  vars(): Readonly<Record<string, string>> {
    return {
      CLOUD_STRIPE_API: this.address,
      STRIPE_SECRET_KEY: this.key,
      STRIPE_WEBHOOK_SECRET: FAKE_WEBHOOK_SECRET,
      ...FAKE_PRICES,
    };
  }

  now(): number {
    return Math.floor(Date.now() / 1000) - this.secondsAgo;
  }

  addPrice(id: string, cents: number, monthly: boolean, currency = "usd", product = `prod_${id}`): Thing {
    return this.put({
      id,
      object: "price",
      created: this.now(),
      active: true,
      billing_scheme: "per_unit",
      currency,
      custom_unit_amount: null,
      livemode: false,
      lookup_key: null,
      metadata: {},
      nickname: null,
      product,
      recurring: monthly ? { interval: "month", interval_count: 1, trial_period_days: null, usage_type: "licensed" } : null,
      tax_behavior: "unspecified",
      tiers_mode: null,
      transform_quantity: null,
      type: monthly ? "recurring" : "one_time",
      unit_amount: cents,
      unit_amount_decimal: String(cents),
    });
  }

  get(id: string): Thing {
    const thing = this.things.get(id);
    if (thing === undefined) {
      throw new NoSuchThing(id);
    }
    return thing;
  }

  all(object: string): readonly Thing[] {
    return [...this.things.values()].filter((thing) => thing.object === object).reverse();
  }

  change(id: string, fields: Readonly<Record<string, unknown>>): Thing {
    return this.put({ ...this.get(id), ...fields });
  }

  message(type: string, thing: Thing): StripeMessage {
    return {
      id: this.next("evt"),
      object: "event",
      api_version: "2026-12-16.endive",
      created: this.now(),
      type,
      livemode: false,
      pending_webhooks: 1,
      data: { object: this.shown(thing, []) as Thing },
      request: { id: null, idempotency_key: null },
    };
  }

  signature(body: string, at = Math.floor(Date.now() / 1000), secret = FAKE_WEBHOOK_SECRET): string {
    const digest = createHmac("sha256", secret).update(`${String(at)}.${body}`).digest("hex");
    return `t=${String(at)},v1=${digest},v0=${"0".repeat(64)},destination=we_fake,payload=a25aefc6`;
  }

  pay(sessionId: string, options: PayOptions = {}): { readonly payment: Thing; readonly messages: readonly StripeMessage[] } {
    const session = this.get(sessionId);
    const line = session.bought as { readonly price: string; readonly quantity: number };
    const { perDollar = 1, currency = "usd", discount = 0 } = options;
    const subtotal = Math.round((this.get(line.price).unit_amount as number) * line.quantity * perDollar);
    const tax = session.managed === true ? Math.round(((subtotal - discount) * TAX_PERCENT) / 100) : 0;
    const total = subtotal - discount + tax;
    const done = { status: "complete", amount_subtotal: subtotal, amount_total: total, currency };
    const details = { amount_discount: discount, amount_shipping: 0, amount_tax: tax };
    if (session.mode === "subscription") {
      const subscription = this.put({
        id: this.next("sub"),
        object: "subscription",
        created: this.now(),
        billing_cycle_anchor: this.now(),
        cancel_at: null,
        cancel_at_period_end: false,
        canceled_at: null,
        collection_method: "charge_automatically",
        currency,
        customer: session.customer,
        ended_at: null,
        latest_invoice: null,
        livemode: false,
        metadata: {},
        price: line.price,
        status: "active",
      });
      const { invoice, payment } = this.bill(subscription.id, { ...options, subtotal, tax, total, billingReason: "subscription_create" });
      const paid = this.change(sessionId, {
        ...done,
        payment_status: "paid",
        total_details: details,
        subscription: subscription.id,
        invoice: invoice.id,
      });
      return {
        payment,
        messages: [
          this.message("checkout.session.completed", paid),
          this.message("invoice.paid", invoice),
          this.message("payment_intent.succeeded", payment),
        ],
      };
    }
    const payment = this.charge(session.customer as string, total, currency, options.later === true ? "processing" : "succeeded");
    const paid = this.change(sessionId, {
      ...done,
      payment_status: options.later === true ? "unpaid" : "paid",
      total_details: details,
      payment_intent: payment.id,
    });
    return {
      payment,
      messages: [
        this.message("checkout.session.completed", paid),
        ...(options.later === true ? [] : [this.message("payment_intent.succeeded", payment)]),
      ],
    };
  }

  clear(paymentId: string): StripeMessage {
    const payment = this.change(paymentId, { status: "succeeded", amount_received: this.get(paymentId).amount });
    const session = this.all("checkout.session").find((candidate) => candidate.payment_intent === paymentId);
    return this.message("checkout.session.async_payment_succeeded", this.change(session?.id ?? payment.id, { payment_status: "paid" }));
  }

  renew(subscriptionId: string): { readonly payment: Thing; readonly messages: readonly StripeMessage[] } {
    const subtotal = this.get(this.get(subscriptionId).price as string).unit_amount as number;
    const { invoice, payment } = this.bill(subscriptionId, { subtotal, tax: 0, total: subtotal, billingReason: "subscription_cycle" });
    return { payment, messages: [this.message("invoice.paid", invoice), this.message("payment_intent.succeeded", payment)] };
  }

  refund(paymentId: string, amount: number): readonly StripeMessage[] {
    const charge = this.get(this.get(paymentId).latest_charge as string);
    const returned = (charge.amount_refunded as number) + amount;
    const refund = this.put({
      id: this.next("re"),
      object: "refund",
      created: this.now(),
      amount,
      charge: charge.id,
      currency: charge.currency,
      metadata: {},
      payment_intent: paymentId,
      reason: null,
      status: "succeeded",
    });
    const changed = this.change(charge.id, { amount_refunded: returned, refunded: returned === charge.amount });
    return [this.message("refund.created", refund), this.message("charge.refunded", changed)];
  }

  failRefund(paymentId: string): StripeMessage {
    const refund = this.all("refund").find((candidate) => candidate.payment_intent === paymentId);
    const charge = this.get(this.get(paymentId).latest_charge as string);
    this.change(charge.id, { amount_refunded: (charge.amount_refunded as number) - (refund?.amount as number), refunded: false });
    return this.message("refund.failed", this.change(refund?.id ?? "", { status: "failed" }));
  }

  dispute(paymentId: string, status = "needs_response"): readonly StripeMessage[] {
    const charge = this.change(this.get(paymentId).latest_charge as string, { disputed: true });
    const dispute = this.put({
      id: this.next("du"),
      object: "dispute",
      created: this.now(),
      amount: charge.amount,
      balance_transactions: [],
      charge: charge.id,
      currency: charge.currency,
      is_charge_refundable: false,
      livemode: false,
      metadata: {},
      payment_intent: paymentId,
      reason: "fraudulent",
      status,
    });
    return [this.message("charge.dispute.created", dispute), this.message("charge.dispute.funds_withdrawn", dispute)];
  }

  decide(paymentId: string, status: "won" | "lost"): StripeMessage {
    const dispute = this.all("dispute").find((candidate) => candidate.payment_intent === paymentId);
    return this.message("charge.dispute.closed", this.change(dispute?.id ?? "", { status }));
  }

  cancelLater(subscriptionId: string): StripeMessage {
    return this.message("customer.subscription.updated", this.change(subscriptionId, { cancel_at_period_end: true }));
  }

  private next(start: string): string {
    this.counter += 1;
    return `${start}_fake${String(this.counter).padStart(6, "0")}`;
  }

  private put(thing: Thing): Thing {
    this.things.set(thing.id, thing);
    return thing;
  }

  private charge(customer: string, amount: number, currency: string, status: "succeeded" | "processing"): Thing {
    const paymentId = this.next("pi");
    const charge = this.put({
      id: this.next("ch"),
      object: "charge",
      created: this.now(),
      amount,
      amount_captured: amount,
      amount_refunded: 0,
      captured: true,
      currency,
      customer,
      disputed: false,
      livemode: false,
      metadata: {},
      paid: true,
      payment_intent: paymentId,
      refunded: false,
      status: "succeeded",
    });
    return this.put({
      id: paymentId,
      object: "payment_intent",
      created: this.now(),
      amount,
      amount_capturable: 0,
      amount_received: status === "succeeded" ? amount : 0,
      canceled_at: null,
      capture_method: "automatic",
      currency,
      customer,
      latest_charge: charge.id,
      livemode: false,
      metadata: {},
      payment_method_types: ["card", "link"],
      status,
    });
  }

  private bill(
    subscriptionId: string,
    bill: PayOptions & { readonly subtotal: number; readonly tax: number; readonly total: number; readonly billingReason: string },
  ): { readonly invoice: Thing; readonly payment: Thing } {
    const subscription = this.get(subscriptionId);
    const currency = bill.currency ?? "usd";
    const received = bill.total - (bill.fromBalance ?? 0);
    const payment = this.charge(subscription.customer as string, received, currency, "succeeded");
    const times = this.all("invoice").filter((invoice) => invoice.for === subscriptionId).length;
    const start = subscription.created + times * MONTH;
    const invoice = this.put({
      id: this.next("in"),
      object: "invoice",
      created: this.now(),
      amount_due: received,
      amount_paid: received,
      amount_remaining: 0,
      billing_reason: bill.billingReason,
      collection_method: "charge_automatically",
      currency,
      customer: subscription.customer,
      for: subscriptionId,
      lines: {
        object: "list",
        data: [
          {
            id: this.next("il"),
            object: "line_item",
            amount: bill.subtotal,
            currency,
            description: "1 x plan",
            discount_amounts: [],
            discountable: true,
            parent: {
              type: "subscription_item_details",
              invoice_item_details: null,
              subscription_item_details: {
                invoice_item: null,
                proration: false,
                proration_details: { credited_items: null },
                subscription: subscriptionId,
                subscription_item: "si_fake",
              },
            },
            period: { start, end: start + MONTH },
            pricing: {
              price_details: { price: subscription.price, product: "prod_fake" },
              type: "price_details",
              unit_amount_decimal: String(bill.subtotal),
            },
            quantity: 1,
            quantity_decimal: "1",
            taxes: [],
          },
        ],
        has_more: false,
        total_count: 1,
        url: "/v1/invoices/lines",
      },
      livemode: false,
      metadata: {},
      parent: { type: "subscription_details", quote_details: null, subscription_details: { metadata: {}, subscription: subscriptionId } },
      starting_balance: -(bill.fromBalance ?? 0),
      status: "paid",
      subtotal: bill.subtotal,
      total: bill.total,
      total_discount_amounts: bill.discount === undefined ? [] : [{ amount: bill.discount, discount: "di_fake" }],
      total_excluding_tax: bill.total - bill.tax,
    });
    this.put({
      id: this.next("inpay"),
      object: "invoice_payment",
      created: this.now(),
      amount_paid: received,
      amount_requested: received,
      currency,
      invoice: invoice.id,
      is_default: true,
      livemode: false,
      payment: { type: "payment_intent", payment_intent: payment.id },
      status: "paid",
      status_transitions: { canceled_at: null, paid_at: this.now() },
    });
    this.change(subscriptionId, { latest_invoice: invoice.id });
    return { invoice, payment };
  }

  private shown(thing: Thing, expand: readonly string[]): unknown {
    const { bought, managed: _managed, for: _for, price: _price, ...rest } = thing;
    if (thing.object === "payment_intent" && expand.includes("latest_charge") && typeof thing.latest_charge === "string") {
      return { ...rest, latest_charge: this.shown(this.get(thing.latest_charge), []) };
    }
    if (thing.object === "checkout.session" && expand.includes("line_items")) {
      const line = bought as { readonly price: string; readonly quantity: number };
      return {
        ...rest,
        line_items: {
          object: "list",
          data: [
            {
              id: "li_fake",
              object: "item",
              amount_total: thing.amount_total,
              currency: thing.currency,
              price: this.get(line.price),
              quantity: line.quantity,
            },
          ],
          has_more: false,
          url: `/v1/checkout/sessions/${thing.id}/line_items`,
        },
      };
    }
    return rest;
  }

  private list(object: string, fields: URLSearchParams, path: string): Answer {
    const limit = Number(fields.get("limit") ?? "10");
    if (!(limit >= 1 && limit <= 100)) {
      return refuse(400, "parameter_invalid_integer", "limit");
    }
    const from = Number(fields.get("created[gte]") ?? "0");
    const to = Number(fields.get("created[lte]") ?? "9999999999");
    const paymentOf = (thing: Thing) =>
      object === "invoice_payment" ? (thing.payment as { payment_intent: string }).payment_intent : thing.payment_intent;
    const matches = this.all(object).filter(
      (thing) =>
        thing.created >= from &&
        thing.created <= to &&
        (fields.get("customer") ?? thing.customer) === thing.customer &&
        (fields.get("product") ?? thing.product) === thing.product &&
        (fields.get("active") ?? String(thing.active)) === String(thing.active) &&
        (fields.get("invoice") ?? thing.invoice) === thing.invoice &&
        (fields.get("subscription") ?? thing.subscription) === thing.subscription &&
        (fields.get("payment_intent") ?? fields.get("payment[payment_intent]") ?? paymentOf(thing)) === paymentOf(thing) &&
        (object === "subscription" && !fields.has("status")
          ? thing.status !== "canceled"
          : (fields.get("status") ?? thing.status) === thing.status),
    );
    const after = fields.get("starting_after");
    const start = after === null ? 0 : matches.findIndex((thing) => thing.id === after) + 1;
    const expand = fields.getAll("expand[]").map((name) => name.replace(/^data\./, ""));
    return {
      status: 200,
      body: {
        object: "list",
        url: path,
        has_more: matches.length > start + limit,
        data: matches.slice(start, start + limit).map((thing) => this.shown(thing, expand)),
      },
    };
  }

  private answer(request: http.IncomingMessage, body: string): Answer {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const method = request.method ?? "GET";
    const parts = url.pathname.split("/").slice(2);
    const group = parts[0] === "checkout" || parts[0] === "billing_portal" ? parts.slice(0, 2) : parts.slice(0, 1);
    const [id, action] = parts.slice(group.length);
    const route = `${method} /v1/${group.join("/")}${id === undefined ? "" : "/:id"}${action === undefined ? "" : `/${action}`}`;
    this.calls.push(route);
    if (this.down) {
      return { status: 503, body: { error: { type: "api_error", message: "Try again later." } } };
    }
    if (request.headers.authorization !== `Bearer ${this.key}`) {
      return refuse(401, "api_key_invalid", "Invalid API Key provided.");
    }
    if (!/^\d{4}-\d{2}-\d{2}\.\w+$/.test(String(request.headers["stripe-version"]))) {
      return refuse(400, "invalid_version", "No version was sent.");
    }
    const allowed = ALLOWED_FIELDS[route];
    if (allowed === undefined) {
      return refuse(404, "url_invalid", `Unrecognized request URL (${route}).`);
    }
    const fields = method === "GET" ? url.searchParams : new URLSearchParams(body);
    const unknown = [...fields.keys()].find((name) => !allowed.test(name));
    if (unknown !== undefined) {
      return refuse(400, "parameter_unknown", `Received unknown parameter: ${unknown}`);
    }
    const onceKey = request.headers["idempotency-key"];
    const before = typeof onceKey === "string" ? this.once.get(onceKey) : undefined;
    if (before !== undefined) {
      return before.question === `${route} ${body}`
        ? before.answer
        : { status: 400, body: { error: { type: "idempotency_error", message: "The key was used for another request." } } };
    }
    let answer: Answer;
    try {
      answer = this.act(route, id, fields, url.pathname);
    } catch (error) {
      if (!(error instanceof NoSuchThing)) {
        throw error;
      }
      answer = refuse(404, "resource_missing", `No such thing: ${error.message}`);
    }
    if (typeof onceKey === "string" && method === "POST") {
      this.once.set(onceKey, { question: `${route} ${body}`, answer });
    }
    return answer;
  }

  private act(route: string, id: string | undefined, fields: URLSearchParams, path: string): Answer {
    const ok = (thing: Thing): Answer => ({ status: 200, body: this.shown(thing, fields.getAll("expand[]")) });
    switch (route) {
      case "POST /v1/customers":
        return ok(
          this.put({ id: this.next("cus"), object: "customer", created: this.now(), email: fields.get("email"), livemode: false }),
        );
      case "POST /v1/products":
        return ok(
          this.put({
            id: this.next("prod"),
            object: "product",
            created: this.now(),
            active: true,
            name: fields.get("name"),
            metadata: { bluebox: fields.get("metadata[bluebox]") },
          }),
        );
      case "POST /v1/prices":
        return ok(
          this.addPrice(
            this.next("price"),
            Number(fields.get("unit_amount")),
            fields.get("recurring[interval]") === "month",
            fields.get("currency") ?? "",
            this.get(fields.get("product") ?? "").id,
          ),
        );
      case "POST /v1/webhook_endpoints": {
        const events = [...fields].flatMap(([name, value]) => (name.startsWith("enabled_events") ? [value] : []));
        const endpoint = { id: this.next("we"), object: "webhook_endpoint", created: this.now(), url: fields.get("url"), status: "enabled", enabled_events: events };
        return { status: 200, body: { ...this.put(endpoint), secret: FAKE_WEBHOOK_SECRET } };
      }
      case "POST /v1/checkout/sessions":
        return this.openSession(fields);
      case "POST /v1/checkout/sessions/:id/expire":
        return this.get(id ?? "").status === "open"
          ? ok(this.change(id ?? "", { status: "expired", url: null }))
          : refuse(400, "checkout_session_not_open", "Only open sessions can be expired.");
      case "POST /v1/subscriptions/:id":
        return ok(this.change(id ?? "", { cancel_at_period_end: fields.get("cancel_at_period_end") === "true" }));
      case "DELETE /v1/subscriptions/:id":
        return ok(this.change(id ?? "", { status: "canceled", canceled_at: this.now(), ended_at: this.now() }));
      case "POST /v1/billing_portal/configurations":
        return ok(
          this.put({
            id: this.next("bpc"),
            object: "billing_portal.configuration",
            created: this.now(),
            active: true,
            asked: Object.fromEntries(fields),
          }),
        );
      case "POST /v1/billing_portal/sessions": {
        this.get(fields.get("configuration") ?? "");
        const customer = this.get(fields.get("customer") ?? "").id;
        const session = this.next("bps");
        return ok(
          this.put({
            id: session,
            object: "billing_portal.session",
            created: this.now(),
            customer,
            return_url: fields.get("return_url"),
            url: `${this.portalPage}${session}`,
          }),
        );
      }
      default: {
        if (id !== undefined) {
          return ok(this.get(id));
        }
        const objects: Readonly<Record<string, string>> = {
          "GET /v1/products": "product",
          "GET /v1/prices": "price",
          "GET /v1/webhook_endpoints": "webhook_endpoint",
          "GET /v1/checkout/sessions": "checkout.session",
          "GET /v1/payment_intents": "payment_intent",
          "GET /v1/invoice_payments": "invoice_payment",
          "GET /v1/disputes": "dispute",
          "GET /v1/refunds": "refund",
          "GET /v1/subscriptions": "subscription",
        };
        return this.list(objects[route] ?? "", fields, path);
      }
    }
  }

  private openSession(fields: URLSearchParams): Answer {
    const price = this.get(fields.get("line_items[0][price]") ?? "");
    const mode = fields.get("mode");
    if ((mode === "subscription") !== (price.recurring !== null)) {
      return refuse(400, "parameter_invalid", "The mode does not fit the price.");
    }
    if (!(fields.get("success_url") ?? "").startsWith("http") || this.get(fields.get("customer") ?? "").object !== "customer") {
      return refuse(400, "parameter_missing", "success_url and customer are needed.");
    }
    const secondsOpen = Number(fields.get("expires_at") ?? Date.now() / 1_000 + LONGEST_ORDER_SECONDS) - Date.now() / 1_000;
    if (secondsOpen < SHORTEST_ORDER_SECONDS || secondsOpen > LONGEST_ORDER_SECONDS) {
      return refuse(400, "parameter_invalid", "expires_at must be between 30 minutes and 24 hours from now.");
    }
    const id = this.next("cs_test");
    return {
      status: 200,
      body: this.shown(
        this.put({
          id,
          object: "checkout.session",
          created: this.now(),
          amount_subtotal: price.unit_amount,
          amount_total: price.unit_amount,
          bought: { price: price.id, quantity: Number(fields.get("line_items[0][quantity]")) },
          cancel_url: fields.get("cancel_url"),
          client_reference_id: fields.get("client_reference_id"),
          currency: price.currency,
          customer: fields.get("customer"),
          expires_at: this.now() + Math.round(secondsOpen),
          invoice: null,
          livemode: false,
          managed: fields.get("managed_payments[enabled]") === "true",
          metadata: {},
          mode,
          payment_intent: null,
          payment_status: "unpaid",
          status: "open",
          subscription: null,
          success_url: fields.get("success_url"),
          total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 0 },
          ui_mode: "hosted_page",
          url: `${this.checkoutPage}${id}`,
        }),
        [],
      ),
    };
  }
}

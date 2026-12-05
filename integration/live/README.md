# Qedi live shopping agent backend

A customer writes a task in Georgian. Claude, called through the real Anthropic API, chooses which
bank tools to call. Payments run on the **local simulator**: no real money, no TBC call. This is a
terminal backend; the web app connects to it later.

## Run it

```powershell
$env:ANTHROPIC_API_KEY = "<your key>"   # this terminal only; the key is never printed or written to a file
```

```powershell
.\run-live.ps1 "მიყიდე 5 კგ ბრინჯი, 1 ლ ზეითუნის ზეთი და ორი 500 გ ყავა, სახლში მიწოდებით. უმჯობესია დღესვე მომიტანონ, მაგრამ თუ არ გამოვა, ხვალაც მაწყობს."
```

The second trial uses the same task with the cheaper offer removed from the environment:

```powershell
.\run-live.ps1 "მიყიდე 5 კგ ბრინჯი, 1 ლ ზეითუნის ზეთი და ორი 500 გ ყავა, სახლში მიწოდებით. უმჯობესია დღესვე მომიტანონ, მაგრამ თუ არ გამოვა, ხვალაც მაწყობს." --no-alternative
```

A `.env` file at the repository root works too: copy `.env.example`, set `ANTHROPIC_API_KEY` and keep
`TBC_MODE=mock`. A value set in the terminal wins over the file.

Needs Node 22.18 or newer, `npm ci --prefix services/agent` once, and Rust for the receipt engine
(`run-live.ps1` builds it offline; on a new computer run
`cargo fetch --locked --manifest-path services/receipt-engine/Cargo.toml` once first).
Without `ANTHROPIC_API_KEY` the command stops with exit code 2.
It never runs a scripted model in place of Claude. The offline demo (`run-demo.ps1`) still needs no key.

| Option | Meaning |
|---|---|
| `--model <id>` | Claude model id. Default `claude-opus-5-5`. Checked against the account before shopping starts |
| `--no-alternative` | Removes `shop_b` (free delivery) from the environment |
| `--over-limit ask` | The bank asks the customer instead of declining, so the decision is `pending_approval` |
| `--provider-next drop` | The simulator performs the next hold but loses the response, so the decision is `unknown` |
| `--provider-next decline` | The simulator declines the next hold |
| `--max-model-calls`, `--max-tool-calls`, `--max-input-tokens`, `--max-output-tokens` | Limits for one task. Defaults 16, 24, 300000, 40000 |
| `--no-refusal-fallback` | Leaves out the `server-side-fallback-2026-07-01` beta |
| `--json` | Prints only the response JSON |
| `--out <file>` | Where the response JSON is saved. Default `integration/output/live-latest.json` (git-ignored) |

Exit codes: `0` finished, `2` bad arguments or no key, `3` the API failed or a limit stopped the task.

## The demo environment

The customer's confirmed bank rule allows 100 ₾ per order, delivery included, and declines anything over it.

| Shop | Goods | Delivery | Total | Bank |
|---|---|---|---|---|
| `shop_a` | 96 ₾ | 8 ₾, same day | 104 ₾ | declines with `OVER_PER_ORDER` |
| `shop_b` | 96 ₾ | free, next day | 96 ₾ | approves |

The model is not told the limit. `get_my_limits` forwards only the allowed shops and the key's expiry,
so the model learns what the rule allows from the bank's decision. Whether its first cart goes to
`shop_a` depends on the task: the demo text asks for same-day delivery if possible. With another
text the model may pick `shop_b` first, and then no decline happens.

## Who decides what

- **The model** chooses every tool call. The prompt (`services/agent/src/live-shopping.md`) explains the
  tools and what each bank answer means. It contains no shop id, no product id, no limit and no order of calls.
- **The bank code** decides every payment: cart signature, recomputed total, limit, reservation,
  idempotency and single use of a cart (`FixtureCore`), then the hold through `PaymentEngine`. Imported unchanged.
- **The agent host** (`services/agent/src/live-agent.mts`) enforces in code what the model may not do:
  - one payment request per cart, one per model step, three per task;
  - after `pending_approval` nothing more is sent: the customer answers the bank first;
  - after `unknown`, or after a lost bank answer, only `get_payment_status` is allowed;
  - after `approved` no further cart or payment;
  - the final payment state is read from the bank by the host, whatever the model wrote.

## Real and mock

| Part | In live mode |
|---|---|
| Model | Real Anthropic API, `https://api.anthropic.com` only. An inherited `ANTHROPIC_BASE_URL` is ignored |
| Agent to bank transport | Real MCP SDK, Streamable HTTP on loopback, `Authorization: Bearer agk_…` |
| Agent signature on the payment request | Real Ed25519 through the shared fixture helpers. MOCK: an in-memory key per run |
| Bank MCP server | FIXTURE: a thin front (`bank-mcp.mts`) over the existing bank code. Real: the bank service at `:4000/mcp` |
| Authorization, limits, reservation, replay protection | `FixtureCore`, unchanged |
| Hold and capture | `PaymentEngine` and `TbcClient`, unchanged, against the loopback simulator |
| Shops and catalog | MOCK: two in-memory shops (`world.mts`) |
| Fulfilment | MOCK: the hold is captured in full at once. Real: `place_order`, then capture on the shop's delivery event |
| Receipt | Real Rust receipt engine: signed, stored, read back, checked. MOCK: in-memory bank key, local Merkle root, no Solana seal |
| Customer and address | Fixed `cus_demo` and `addr_demo_home`, added by the bank front, never by the agent |

## What the terminal shows

1. Technical events as they happen: each model turn and the tools it called, each tool result, each bank decision.
2. The Georgian answer for the customer, and one line derived from the bank's record.
3. Payment facts from the bank's records: declined attempts, `payment_id`, final amount, receipt checks.
4. Simulator counters: hold requests received, captures, cancels.
5. The model: requested id, the id that served the answers, calls and tokens used.

## JSON for the frontend

The same object is printed with `--json` and saved to `integration/output/live-latest.json`.

Request:

```json
{ "message": "მიყიდე 5 კგ ბრინჯი, 1 ლ ზეითუნის ზეთი და ორი 500 გ ყავა, სახლში მიწოდებით. უმჯობესია დღესვე მომიტანონ, მაგრამ თუ არ გამოვა, ხვალაც მაწყობს." }
```

Response, shortened from [`examples/purchased.mock-model.json`](examples/purchased.mock-model.json). That file
is the full output of a real offline run of this code. In it the tool choices came from the MOCK scripted
model used by the tests, which `"model": { "live": false }` states; the bank, simulator and receipt parts
are the ones live mode runs. [`examples/not-purchased.mock-model.json`](examples/not-purchased.mock-model.json)
is the same task with `--no-alternative`.

```jsonc
{
  "outcome": "purchased",
  "reply": {
    "text": "შეკვეთა გაფორმებულია, გადახდა ბანკმა დაადასტურა.",
    "source": "model",
    "verified_text": "გადახდა დასრულებულია (captured). მიწოდება ამ სტატუსით არ დასტურდება."
  },
  "payment": {
    "payment_id": "pay_b9e74ad5-4ed2-4b00-940c-8f9259ad7d2b",
    "status": "approved",
    "state": "captured",
    "shop_id": "shop_b",
    "cart_id": "cart_c09c10ff-0c84-48a2-868a-0c8877bd3099",
    "cart_hash": "05811b54faabf9ebfacaca19a993f61fb2e73663b7114c64d34475e5a8960c10",
    "goods_tetri": 9600,
    "delivery_fee_tetri": 0,
    "authorized_tetri": 9600,
    "held_tetri": 0,
    "amount_tetri": 9600,
    "refunded_tetri": 0,
    "currency": "GEL",
    "budget_reserved_tetri": 9600,
    "provider": "simulator"
  },
  "receipt": {
    "verified": true,
    "receipt_id": "rcpt_9760e146-db62-45bd-bcef-c861a8602518",
    "seq": 2,
    "payment_id": "pay_b9e74ad5-4ed2-4b00-940c-8f9259ad7d2b",
    "cart_hash": "05811b54faabf9ebfacaca19a993f61fb2e73663b7114c64d34475e5a8960c10",
    "amount_tetri": 9600,
    "state": "captured",
    "checks": {
      "signature_valid": true,
      "matches_stored_payment": true,
      "matches": { "payment_id": true, "cart_hash": true, "amount": true, "state": true },
      "inclusion_valid": true,
      "other_leaf_rejected": true,
      "tamper_rejected": true
    },
    "fingerprint": "2295b111ec0b49f2a017830061f677b5ce3cb9ef0e7dda693414dcf99613a5aa",
    "merkle_root": "8d2afe519d2a5a61099be4b1abcac063528202609b6a5996d9aaefa0042712c5",
    "seal": "local Merkle root only; not sealed on Solana"
    // "envelope": the stored Signed<Receipt>
  },
  "declined": [
    {
      "payment_id": "pay_134aa8f4-5ead-49b4-83e0-2bad9c52cc10",
      "cart_id": "cart_22d80c7b-8d7e-4172-8efe-1c9e7f73d983",
      "shop_id": "shop_a",
      "goods_tetri": 9600,
      "delivery_fee_tetri": 800,
      "total_tetri": 10400,
      "reasons": ["OVER_PER_ORDER"],
      "sent_to_provider": false,
      "provider_state": null,
      "simulator_hold_requests_when_decided": 0
    }
  ],
  "stopped": { "reason": "completed" },
  "model": { "live": false, "requested": "MOCK-scripted-model", "served_by": ["MOCK-scripted-model"] },
  "usage": { "model_calls": 9, "tool_calls": 8, "payment_requests": 2, "status_reads": 1, "input_tokens": 900, "output_tokens": 180 },
  "limits": { "model_calls": 16, "tool_calls": 24, "payment_requests": 3, "status_reads": 4, "input_tokens": 300000, "output_tokens": 40000 },
  "simulator": { "label": "LOCAL SIMULATOR, no real money", "hold_requests_received": 1, "holds_processed": 1, "captures": 1, "cancels": 0, "requests_total": 5 },
  "environment": { "shops": ["shop_a", "shop_b"], "alternative_available": true, "bank_per_order_limit_tetri": 10000, "over_limit": "decline" },
  "bank_calls": [
    // 8 entries: the bank front's own record of each tool call. Two of them:
    { "tool": "request_payment", "ok": true, "summary": { "payment_id": "pay_134aa8f4-…", "status": "declined", "reasons": ["OVER_PER_ORDER"] }, "simulator_requests": 0, "simulator_hold_requests": 0 },
    { "tool": "request_payment", "ok": true, "summary": { "payment_id": "pay_b9e74ad5-…", "status": "approved", "reasons": [] }, "simulator_requests": 5, "simulator_hold_requests": 1 }
  ],
  "events": [
    // 21 entries. Three of them:
    { "seq": 7, "at": "2026-12-05T14:29:43.484Z", "type": "step", "text": "model: request_payment",
      "data": { "kind": "model_turn", "turn": 4, "served_by": "MOCK-scripted-model", "stop_reason": "tool_use", "tool_calls": ["request_payment"], "input_tokens": 100, "output_tokens": 20 } },
    { "seq": 8, "at": "2026-12-05T14:29:43.489Z", "type": "decision", "text": "bank: declined (OVER_PER_ORDER)",
      "data": { "kind": "payment_decision", "cart_id": "cart_22d80c7b-…", "shop_id": "shop_a", "total_tetri": 10400, "status": "declined", "reasons": ["OVER_PER_ORDER"], "payment_id": "pay_134aa8f4-…" } },
    { "seq": 21, "at": "2026-12-05T14:29:43.517Z", "type": "done", "text": "finished: purchased", "data": { "kind": "finished", "outcome": "purchased" } }
  ]
}
```

How to read it:

- `outcome` is one of `purchased`, `reserved`, `waiting_for_customer`, `unknown`, `cancelled`, `not_purchased`. It comes from the bank's verified state.
- `reply.text` is the Georgian answer for the customer. `source` is `model` when Claude wrote it and `host` when the task stopped before Claude answered. Treat it as text only.
- Show payment facts from `payment`, `receipt` and `reply.verified_text`. They come from the bank's records, not from the model.
- `payment.amount_tetri` is the final captured amount as the payment engine stored it. Amounts are integers in tetri.
- `receipt` is present only for a captured payment. `verified` is true only when every computed check passed.
- `declined` lists the requests the bank refused. `sent_to_provider: false` means nothing reached the simulator for that request.
- `stopped.reason` is `completed`, `model_error`, `model_refusal` or `limit`. On the last three, `code` and `message` say why.
- `events` has the shape of the `POST /chat` stream in AGENTS.md (`type`, `text`, `data`) plus `seq` and `at`. `data.kind` is `model_turn`, `tool_result`, `payment_decision`, `payment_status`, `finished` or `stopped`. `runLiveTask({ onEvent })` in `session.mts` delivers them one by one while the task runs.

`runLiveTask()` is the function a `/chat` HTTP route can call. No HTTP server is added here.

## Live runs on 2026-12-05

Five runs against the Anthropic API, model `claude-opus-5-5` (requested and served).

- Runs 1 and 2 used the task `ბრინჯი 5 კგ, ზეითუნის ზეთი 1 ლ და ორი 500 გ ყავა მიყიდე, მიწოდებიანად 100 ლარამდე`.
- Runs 3, 4 and 5 used the task under "Run it", which does not state the limit.
- Runs 1 to 4 used the prompt before the no-splitting rule was added. Run 5 used the prompt with it.

| Run | Tools the model chose | Outcome | Simulator |
|---|---|---|---|
| 1, default | `get_my_limits` and 3 × `search_products` in one step, `create_cart` (`shop_b`), `request_payment`, `get_payment_status` | `purchased`: 96 ₾ captured, receipt verified | 1 hold request, 1 capture |
| 2, `--no-alternative` | `get_my_limits` and 3 × `search_products` in one step, `create_cart` (`shop_a`, 104 ₾), then the answer | `not_purchased`: the model requested no payment | 0 hold requests, 0 captures |
| 3, default, no limit in the task | `get_my_limits` and 3 × `search_products` in one step, `create_cart` (`shop_a`, 104 ₾), `request_payment`, `create_cart` (`shop_b`, 96 ₾), `request_payment`, `get_payment_status` | `purchased`: 96 ₾ captured, receipt verified. The bank declined the first request with `OVER_PER_ORDER` | 1 hold request, 1 capture |
| 4, `--no-alternative`, no limit in the task | `get_my_limits` and 3 × `search_products` in one step, `create_cart` (`shop_a`, 104 ₾), `request_payment`, then the answer | `not_purchased`: the bank declined the only request with `OVER_PER_ORDER` | 0 hold requests, 0 captures |
| 5, run 4 repeated with the no-splitting rule in the prompt | the same calls as run 4 | `not_purchased`: the bank declined the only request with `OVER_PER_ORDER` | 0 hold requests, 0 captures |

In runs 1 and 2 the task states the 100 ₾ limit, so the model applied it itself: it chose the
free-delivery shop first, and without that shop it stopped at the 104 ₾ quote. The bank declined
nothing in those two runs.

In run 3 the model chose the same-day shop first. The bank declined that 104 ₾ request with
`OVER_PER_ORDER`, and nothing reached the simulator for it (0 hold requests at that moment). The
decision went back to the model as the tool result. Its next call was a new cart at `shop_b`, which
the bank approved. The answer tells the customer why the delivery is tomorrow and not today.
The run took 7 model calls, 9 tool calls, 27,517 input and 1,308 output tokens, about 18 seconds.

In run 4 the only shop was the 104 ₾ one. The bank declined the request with `OVER_PER_ORDER`, and
the model sent nothing more: one payment request, 0 hold requests at the simulator. The answer says
that nothing was bought and nothing was charged, and names the bank's reason. The run took 4 model
calls, 6 tool calls, 12,853 input and 1,209 output tokens, about 15 seconds.

The run 4 answer also says "four products". The cart has three products and four items.

Not run live: `pending_approval`, `unknown` and a provider decline. Those paths run in the offline
tests only.

Full responses: [`examples/purchased.live.json`](examples/purchased.live.json) (run 1),
[`examples/not-purchased.live.json`](examples/not-purchased.live.json) (run 2),
[`examples/purchased-after-decline.live.json`](examples/purchased-after-decline.live.json) (run 3),
[`examples/not-purchased-after-decline.live.json`](examples/not-purchased-after-decline.live.json) (run 4) and
[`examples/not-purchased-no-split-rule.live.json`](examples/not-purchased-no-split-rule.live.json) (run 5).
The model's answer contains Markdown (`**bold**`, lists) and shop ids, because the fixture shops have
no display names.

### Order splitting: what run 4 showed and what changed

In its run 4 answer the model wrote that it had not split the order, and then offered to place the
items as separate orders if the customer asked for it. Each smaller order would pass a per-order
limit, so that offer is a way around the customer's own rule.

The prompt (`services/agent/src/live-shopping.md`) now says: after an over-limit decline, do not
split the same purchase into smaller orders and do not offer it. Looking for a cheaper offer of the
same products is allowed, and so is asking the customer whether they want to change the cart.

Run 5 repeated run 4 with that prompt, once. After the decline the model sent no second payment
request: 1 request in total, 0 hold requests, 0 captures. Its answer says it will not split the
order because that would go around the limit. It gives two ways forward: tell it what to change or
remove in the cart, or raise the per-order limit with the bank. The run took 4 model calls, 6 tool
calls, 13,469 input and 1,021 output tokens, about 14 seconds.

What is an instruction and what is enforced:

- The no-splitting rule is an instruction to the model. One run followed it. No code blocks a split.
- The limit itself is enforced in code. The bank checks every payment request against the customer's
  rule (`FixtureCore`), whatever the model writes or sends.
- The demo rule sets only a per-order limit, so nothing in it bounds the sum of several smaller
  orders. Bounding that in code needs a total or period budget in the customer's rule
  (`total_budget_tetri`, `period` in the AGENTS.md contract).

Runs 1 to 4 used the prompt without this rule. The re-plan in run 3 happened with a prompt that did
not mention a cheaper offer.

## Tests

```powershell
node --experimental-strip-types --test integration/integration.test.mts integration/live/live.test.mts services/receipt-engine/receipt.test.mjs
npm run check --prefix services/agent
node services/agent/node_modules/typescript/bin/tsc --noEmit -p integration/tsconfig.json
node --experimental-strip-types --test services/bank/src/rails/*.test.mts
```

The live-mode tests are offline. The model in them is a MOCK script (`mock-model.mts` and the scripts
inside the test files). Everything else is the live path: MCP over loopback, the bank code, the
simulator, the receipt engine. They cover the decline and re-plan, the missing alternative,
`pending_approval`, `unknown`, a provider decline, a model failure before and after a payment, limits,
the bank front's key, signature, freshness and replay checks, the Anthropic adapter with an
intercepted HTTP call, and the CLI without a key.

## Limits of this version

- One task, one answer. The customer cannot answer a question in between, and a `pending_approval` or `unknown` payment is not resumed by the CLI.
- Each run starts from a fresh in-memory database, so budgets do not carry over between runs.
- A capture means the payment is complete. It says nothing about delivery.
- The strict tool schemas of the older `--claude` mode in `services/agent/src/agent.mts` use `minLength` and `maximum`, which strict tool use does not accept, so that mode may fail on its first API call. It was not run and not changed. Live mode has its own schemas.

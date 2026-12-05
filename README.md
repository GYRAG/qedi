# Qedi

**Controlled payments for AI shopping agents in Georgia**

A customer gives an assistant permission to buy groceries for up to **100 GEL per order, including delivery**. The assistant finds a 96 GEL basket. Delivery brings the total to 104 GEL. Can it find an acceptable free delivery slot? If it cannot, who gets to approve the extra 4 GEL?

Qedi gives the customer control over that decision. The agent can search and change its plan. A separate service checks the exact basket before any payment request reaches the provider. The customer can approve one exception or revoke the agent’s permission.

**Project stage:** Hackathon design. The diagrams describe the intended system. Provider sandbox access and live integration results still need confirmation.

[Detailed design](./PLAN.md) · [UI design guide and offline kit](./docs/design-system/README.md) · [Team plan in Georgian](./TEAM_PLAN.md)

## From shopping request to payment

The model reads the customer’s Georgian request and uses the Model Context Protocol (MCP) to get a merchant quote. The quote includes the items, quantities, merchant, delivery fee, currency and expiry. The bank core checks this quote against the customer’s rule.

```mermaid
flowchart TD
    Rule["Customer confirms a spending rule"] --> Agent["Shopping agent requests a signed basket"]
    Agent --> Check{"Bank core checks the basket"}
    Check -->|Within rule| Reserve["Reserve budget and record attempt"]
    Check -->|Exception allowed| Ask{"Customer approves this basket?"}
    Check -->|Invalid or revoked| Stop["Stop before payment"]
    Ask -->|Yes| Recheck{"Basket, key and budget still valid?"}
    Ask -->|No| Stop
    Recheck -->|Yes| Reserve
    Recheck -->|No| Stop
    Reserve --> Adapter["Payment adapter sends the request"]
    Adapter --> Verify["Check status with the provider"]
    Verify -->|Captured| Receipt["Issue signed payment receipt"]
    Verify -->|Held| Hold["Show funds on hold"]
    Verify -->|Unknown| Pending["Keep reservation and reconcile"]
    Verify -->|Declined| Release["Show decline and release reservation"]
```

Approval for 104 GEL applies to that basket alone. The next order still has a 100 GEL limit. A callback tells Qedi when to check a payment. Qedi matches the provider’s result to its saved attempt, amount and currency before showing the outcome.

## Who builds what

| Owner | Responsibility | Handoff |
| --- | --- | --- |
| **Gari** | Technical lead. Owns the bank core, agent keys, consent, budget reservations and signed receipts, plus end-to-end tests, Solana Devnet receipt verification and the reproducible demo. | Sends Aleksandre an authorized attempt with a stable ID. Issues a receipt after checking the verified result. Gives the team test results, a receipt verifier and the Explorer link for a confirmed Devnet record. |
| **Toka** | Builds the shopping agent and supermarket MCP service. Handles stock changes, delivery options and signed quotes. | Gives Gari a verifiable basket and Tamar the agent’s explanation for its choice. |
| **Tamar** | Builds the Georgian customer interface for rules, one-time approvals, revocation and transaction history. | Shows the exact basket and total to the customer. Sends the decision for Gari to verify. |
| **Aleksandre** | Owns the TBC API adapter, provider simulator, callbacks, status reconciliation and refunds. | Returns the provider reference, verified amount, currency and outcome to Gari. Labels each run with its environment. |

## Refunds and receipt verification

Refund authority comes from the merchant. A customer’s permission to **spend** does not grant permission to **return** the merchant’s money. A complaint identifies the original payment and the affected items. The core checks the merchant’s policy and the amount still eligible for return.

```mermaid
flowchart TD
    Claim["Complaint about a captured payment"] --> Prior{"Same claim already refunded?"}
    Prior -->|Yes| Existing["Show the existing refund"]
    Prior -->|No| Evidence{"Evidence and merchant authority sufficient?"}
    Evidence -->|No| Review["Send evidence for human review"]
    Evidence -->|Yes| Request["Reserve refundable amount and request refund"]
    Request --> Result{"Provider confirms the result?"}
    Result -->|Yes| Record["Record returned amount and show receipt"]
    Result -->|Uncertain| Wait["Check the original request before retrying"]
```

**Solana’s role.** Gari publishes a fingerprint of the signed receipt, or a batch of receipts, on Devnet. During a dispute, the agent can ask whether a presented receipt matches that record. Changing an item while keeping its price changes the fingerprint. Physical delivery still requires delivery evidence. Personal details and basket contents stay off-chain.

## What the demo must prove

| Scenario | Observable result |
| --- | --- |
| Free delivery is available | The agent switches to a suitable slot and brings the total back to 96 GEL. Its tool calls show how it found the option. |
| Only paid delivery is available | The app asks about the exact 104 GEL basket. Declining results in zero payment-provider calls. |
| Two 70 GEL orders compete for 100 GEL | Only one reservation succeeds. At most one payment request reaches the adapter. |
| The provider response is lost | Qedi shows a pending result and checks the existing attempt before allowing another charge. |
| The same refund is requested twice | The second request shows the original refund. The additional amount returned is zero. |
| A receipt is edited after sealing | The original receipt verifies against the Devnet record. The edited copy fails verification. |

For each demonstration, identify the environment on screen: **local simulator**, **provider sandbox** or **Solana Devnet**. A TBC sandbox payment counts as verified once the team can show the provider’s status for that attempt.

## Run the engine

The shopping agent, the bank checks, the payment engine, the payment simulator and the receipt engine run from Windows PowerShell at the repository root. Payments go to a local simulator: no real money moves and TBC is never called. You need Node 22.18 or newer and Rust stable.

Install once:

```powershell
npm ci --prefix services/agent
cargo fetch --locked --manifest-path services/receipt-engine/Cargo.toml
```

Offline demo of a full purchase. Free, no API key:

```powershell
.\run-demo.ps1
```

Payment engine acceptance demo. Free, no API key:

```powershell
node --disable-warning=ExperimentalWarning services/bank/src/rails/demo.mts
```

Tests. Free, no API key:

```powershell
npm run check --prefix services/agent
node --experimental-strip-types --test integration/integration.test.mts integration/live/live.test.mts services/receipt-engine/receipt.test.mjs
node --experimental-strip-types --test services/bank/src/rails/*.test.mts
```

Live agent. Paid: each run calls the Anthropic API. Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY`, or set it in the terminal with `$env:ANTHROPIC_API_KEY = "<your key>"`. Keep `TBC_MODE=mock`.

```powershell
.\run-live.ps1 "მიყიდე 5 კგ ბრინჯი, 1 ლ ზეითუნის ზეთი და ორი 500 გ ყავა, სახლში მიწოდებით. უმჯობესია დღესვე მომიტანონ, მაგრამ თუ არ გამოვა, ხვალაც მაწყობს."
```

More: [live agent and its JSON output](./integration/live/README.md) · [offline integration demo, in Georgian](./integration/README.md) · [payment engine and simulator](./services/bank/src/rails/README.md).

## Run the browser app (PowerShell)

From the repository root, install Node >=22.18, npm and Rust stable, then run:

```powershell
.\run-web.ps1
```

Open **http://localhost:5173**. This default is an explicitly labelled offline model fixture;
payments use the local simulator. The launcher installs locked npm packages if missing and builds
the Rust receipt engine. First setup may download dependencies. See
[the web integration guide](integration/web/README.md) for both 104 → 96 GEL and no-alternative demos.

For a real Claude response in the browser, create **`.env` in the repository root, beside
`run-web.ps1`**, and set `ANTHROPIC_API_KEY` locally. Keep `TBC_MODE=mock`. Do not commit this file,
put the key in a `VITE_*` variable, paste it into the browser, or share it in logs/chat.
An `ANTHROPIC_API_KEY` already set in your PowerShell environment takes precedence over `.env`.

```powershell
.\run-web.ps1 -Live
```

Open **http://localhost:5173**, confirm the **Claude API** model label, type a Georgian request and
send it. Live requests incur Anthropic usage; bank payments still use the local simulator. If the
key is absent, startup stops before installation, Rust build or any API call with an explicit
message showing the `.env` location. There is no automatic fallback to a fixture model.
Restart the launcher after editing `.env`; stop any previous demo occupying ports 5173/4200 first.
If a prior task is remembered in this browser tab, inspect its existing result before using the
explicit new-test-task button. Do not retry an uncertain payment as a new task.

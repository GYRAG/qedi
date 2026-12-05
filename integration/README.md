# Qedi — isolated integration demo

## ერთი ბრძანება PowerShell-ში

```powershell
& 'C:\Users\gagan\Desktop\qedi-integration-codex\run-demo.ps1'
```

საჭიროა Node >=22.18 და Rust stable. Cargo crates ამ კომპიუტერზე უკვე
cached-ია; runner იყენებს `cargo build --locked --offline`. სხვა კომპიუტერზე
პირველად გაუშვით `cargo fetch --locked --manifest-path services/receipt-engine/Cargo.toml`.
დემოს npm install, Anthropic key ან TBC credential არ სჭირდება.

ყოველი გაშვება ქმნის ახალ `:memory:` SQLite-ს, ephemeral keys-ს და simulator-ს
თავისუფალ loopback port-ზე. დასასრულს DB და მხოლოდ მისივე simulator იხურება.
არც ერთი საწყისი checkout არ იცვლება. `integration/output/latest.json` შეიცავს
agent tool trace-ს, ქვითარს, წყაროს ველებსა და ადგილობრივ Merkle proof-ს.

## Live რეჟიმი (ნამდვილი Claude, ლოკალური სიმულატორი)

```powershell
& 'C:\Users\gagan\Desktop\qedi-live-agent-claude\run-live.ps1' "<დავალება ქართულად>"
```

საჭიროა `ANTHROPIC_API_KEY` ტერმინალში. გასაღების გარეშე ბრძანება ჩერდება და
scripted მოდელზე არ გადადის. დეტალები, JSON მაგალითი ფრონტენდისთვის და
real-vs-mock ცხრილი: [`live/README.md`](live/README.md). ზემოთ აღწერილი ოფლაინ
დემო უცვლელია და გასაღებს არ საჭიროებს.

## საწყისი წყაროები

ზუსტი provenance: `sources.json`.

- payment: `e5f4e71218e89cd424eeb7f4954129bb841490a2` — ადგილობრივი Git commit.
- receipt: `bf6d39f390d449acff22daa062ec007bfc73f6ae` — ადგილობრივი Git commit.
- agent snapshot: `736cb37b8edd856764bd9971e450ebe75886e5a2`.
  თავდაპირველ checkout-ში agent იყო untracked და commit არ ჰქონდა. მისი უცვლელი
  კოდი დაკოპირდა და snapshot commit გაკეთდა მხოლოდ ახალ integration clone-ში.
  ეს არ არის თავდაპირველ repository-ში ადრე არსებული commit.

ორი სხვა ცნობილი local checkout-ის ისტორია გადავამოწმეთ: ისინი payment-ის
უფრო ძველ ვერსიებს შეიცავდნენ; agent-ის committed history მათშიც არ იყო.

## შესრულებული ჯაჭვი

`ShoppingAgent.run` -> `Bank.call` in-process fixture bridge -> `FixtureCore`
(`PaymentAuthority`) -> `PaymentEngine` -> `TbcClient` -> loopback `MockTbc`.
Capture-ის შემდეგ ქვითრი იკითხება committed payment/order/receipt ჩანაწერებიდან,
იწერება bank Ed25519 signature-ით, ინახება DB-ში და თავიდან იკითხება შესამოწმებლად:
`inspectReceipt` + `verifyInclusion`. Rust binary მუშაობს რეალურად.

პირველი quote: 9600 goods + 800 delivery = 10400 tetri. Agent-ის local task cap
აჩერებს submit-ს. დამატებული optional `Host.recordBudgetDecline` იძახებს მხოლოდ
`FixtureCore.decide`-ს: იგი თავიდან ითვლის თანხას, ინახავს `OVER_PER_ORDER`
უარს და აბრუნებს მიზეზს. **არც engine dispatch და არც provider call არ ხდება.**
ეს არ არის ახალი MCP tool და არ არის ხელოვნურად დაწერილი უარის ჩანაწერი.

რეაქტიული model fixture მიღებულ `OVER_TASK_BUDGET` tool result-ზე პასუხობს
ახალი `search_products` და `create_cart` ზარებით. bridge-ის fixture search
უფასო მიწოდების მოთხოვნას აკავშირებს არსებულ shop-ის `free_slot` ვარიანტთან.
ამიტომ მეორე quote ახალი ID/hash-ითაა; იგივე საქონელი და უფასო მიწოდება = 9600.
შემდგომი `request_payment` იყენებს არსებულ core authorization/reservation-ს და
engine-ის claimHold-ს. ერთი hold და ცალკე capture დასტურდება simulator-ის details-ით.

ქვითრის `payment_id`, `cart_hash`, `amount_tetri`, `state` შედარებულია შენახულ
წყაროებთან და ავტორიზებული კალათის hash-თან. ორი ფოთლის Merkle batch შედგება
იმავე payment-ის held/captured ჩანაწერებისგან. სხვის ფოთოლზე proof ვერ გადის;
capture ქვითრში 9600->10400 ცვლილება ძველ ხელმოწერას არღვევს.
`rule_hash` აქ არის fixture-ის შენახული საჯარო policy projection-ის hash;
ეს არ არის ჯერ არარსებულ shared `Rule`-თან ინტეგრაციის დადასტურება.

Refund-ს ადასტურებს fixture analyst; ერთი operation ID-ის replay-ს simulator-მდე
მეორე refund არ მიაქვს. ცალკე ახალ world-ში hold response იკარგება: agent იღებს
unknown-ს, კითხულობს სტატუსს და host კიდევ ერთხელ იძახებს checkStatus-ს;
provider-ის hold counter რჩება 1 და reservation შენარჩუნებულია.

## ზუსტი საზღვრები

- ნამდვილი: არსებული agent tool loop/guards, payment engine/state machine,
  TBC adapter-ის HTTP კოდი, SQLite records, Ed25519, Rust receipt schema/hash/Merkle.
- MOCK/FIXTURE: model tool choices (არ არის live Claude), bank tool bridge,
  არსებული authorization core/PaymentAuthority implementation, shop/search/slots,
  customer/analyst identity, ephemeral bank/agent/shop keys და shared helper fixtures.
- Provider არის local simulator; რეალური TBC ან sandbox არ გამოძახებულა.
- მთავარი demo in-process Bank interface-ს იყენებს, არა გაშვებულ bank MCP server-ს.
  Agent-ის ცალკე regression suite ამოწმებს MCP SDK-ს localhost fixture server-ზე.
- ადგილობრივი Merkle root დამოწმებულია; Solana network/seal არ შესრულებულა.
- სრული შეძენა აქ ნიშნავს confirmed capture-ს, არა საქონლის მიტანას.
- task claim ამ სუფთა demo-ს DB-შია. გაშვებებს შორის recovery/production identities
  ან გარის bank core-ის ინტეგრაცია ამ შედეგით არ დასტურდება.

Payment engine და receipt adapter უცვლელად შემოტანილია. Agent-ის ერთადერთი
ინტეგრაციული ცვლილებაა optional no-dispatch refusal recorder; payment/unknown/
approval guards არ შესუსტებულა. ახალი bridge არასდროს იძახებს payment demo-ს.

## შემოწმებები

```powershell
node --experimental-strip-types --test integration/integration.test.mts integration/live/live.test.mts services/receipt-engine/receipt.test.mjs
npm run check --prefix services/agent
node services/agent/node_modules/typescript/bin/tsc --noEmit -p integration/tsconfig.json
node --experimental-strip-types --test services/bank/src/rails/*.test.mts
```

Integration: 2 სცენარი; live რეჟიმი: 11 ოფლაინ ტესტი (მოდელი MOCK script-ია);
receipt: 5 ტესტი; agent: TypeScript + 32 ტესტი (აქედან 15 live რეჟიმზე).
ფაქტობრივი ორჯერ გაშვების stdout ინახება `evidence/run-1.txt` და `run-2.txt`-ში.
დეტალური JSON traces არის ignored `output/run-1.json`, `output/run-2.json`.

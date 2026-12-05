# Qedi shopping agent

## გაშვება PowerShell-იდან

Node >=22.18.0. Repository root-იდან, პაკეტების დაყენების გარეშეც:

```powershell
node --experimental-strip-types services/agent/src/demo.mts
```

სცენარი: „ორი ლიტრი რძე მიყიდე, მიწოდებიანად 15 ლარამდე“.
პირველი fixture quote: 2 × 600 + 400 = 1600 tetri; ახალი quote სხვა
მაღაზიიდან: 2 × 600 + 200 = 1400 tetri. პირველი quote არ იგზავნება
გადახდაზე. ეს არის agent-ის task-cap guard და **არა bank-ის recorded decline**.
ერთი simulated hold იგზავნება; bank status `held` არ იწერება როგორც completed.

სხვა სცენარები: `--state=unknown`, `--state=pending_approval`,
`--state=captured`, `--state=declined`. ეს არის provider-ის პასუხების fixtures,
არა რეალური capture/refund ოპერაციები.

შემოწმება (მხოლოდ agent-ის საქაღალდეში):

```powershell
Set-Location C:\Users\gagan\Desktop\qedi-engine\services\agent
npm ci --ignore-scripts
npm run check
npm run demo
```

`check` უშვებს TypeScript-ს და node:test-ს. SDK dependency-ებია
`@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`; dev dependencies:
`typescript`, `tsx`, `@types/node`. Root manifest არ შეგვიცვლია.

## რეალური და simulated ნაწილები

- რეალური კოდი: bounded tool loop, tool validation, cart cache, local budget
  narrowing, one-submission guard, status lookup, Georgian deterministic summary.
- Offline demo: Claude tool_use-ები scripted fixture-ია; bank, merchant,
  signatures, authority და provider სრულად მონიშნული fixtures-ია.
- `--claude` რეალურად იყენებს Anthropic SDK-ს და API credits-ს; საჭიროა არსებული
  `ANTHROPIC_API_KEY`. ამ რეჟიმშიც bank/payment მხოლოდ fixture რჩება.
  ეს რეჟიმი შემოწმებისას არ გაგვიშვია. Fixture სცენარი მხოლოდ რძის მაგალითისთვისაა.
- `connectSimulator(url, secret, 'mock')` იყენებს ნამდვილ MCP SDK Streamable HTTP
  client-ს და Bearer auth-ს. მხოლოდ localhost HTTP `/mcp` დასაშვებია,
  redirect აკრძალულია. Caller-მა უნდა უზრუნველყოს bank-ის `TBC_MODE=mock`;
  არსებული MCP კონტრაქტი provider environment-ს არ აბრუნებს.
- TBC-ის რაიმე endpoint-ს agent არ უკავშირდება. Zero-real-money sandbox-ის
  დადასტურებამდე sandbox/production რეჟიმის ჩართვა არ არის განხორციელებული.

Live რეჟიმი (`src/live-agent.mts`, prompt `src/live-shopping.md`): ბანკის Decision
მოდელს უბრუნდება და შემდეგ ნაბიჯს მოდელი ირჩევს; `pending_approval`, `unknown` და
`approved`-ის შემდეგ host კოდით კეტავს ახალ კალათასა და გადახდას. გაშვება და
აღწერა: `integration/live/README.md`. ამ რეჟიმის 16 ტესტი ოფლაინ სკრიპტებს იყენებს;
ნამდვილი Anthropic API-ით ის ხუთჯერ გაეშვა 2026-12-05-ს (`claude-opus-5-5`); მესამე
გაშვებაში ბანკმა პირველი გადახდა უარყო (`OVER_PER_ORDER`) და მოდელმა სხვა მაღაზიაში
გადაგეგმა, მეოთხეში ალტერნატივა არ იყო და უარის შემდეგ მოდელმა აღარაფერი გაგზავნა.
მეოთხე პასუხი შეკვეთის დაყოფას სთავაზობდა; prompt-ში დაემატა წესი, რომ ლიმიტის
ასაცილებლად დაყოფა არც შესთავაზოს და არც შეასრულოს, და მეხუთე გაშვებაში პასუხმა
დაყოფა აღარ შესთავაზა (იხ. იგივე README). ეს წესი მოდელის ინსტრუქციაა; ლიმიტს კოდით
ბანკი ამოწმებს. `pending_approval` და `unknown` live-ზე არ გაშვებულა.

გაშვებული შემოწმება: TypeScript + 33 node:test case (17 ძველი, 16 live რეჟიმის), მათ შორის ნამდვილი
SDK Streamable HTTP კავშირი localhost fixture bank-თან და Anthropic SDK-ის
request serialization intercepted fetch-ით. რეალური Anthropic/TBC call არ ყოფილა.
შეზღუდულ sandbox-ში loopback fetch დაიბლოკა; იმავე ტესტმა ჩვეულებრივ
ლოკალურ გარემოში გაიარა. ეს bank owner's server-ის ინტეგრაციის დასტური არ არის.

## Claude / bank owner-ისთვის ზუსტი handoff

გთხოვთ მიაწოდოთ AGENTS.md-ში უკვე შეთანხმებული authenticated bank MCP:

1. `get_my_limits({})` → `{summary, remaining, shops, expires_at, task?}`.
2. `search_products({query})` → `{results:[{shop_id, product_id, name,
   category, price_tetri, in_stock, untrusted_text}]}`. სახელში package size
   გარკვევით უნდა ჩანდეს; ალტერნატივა შეიძლება იყოს სხვა დაშვებული მაღაზია.
3. `create_cart({shop_id, items:[{product_id, qty}]})` → `Signed<Cart>`;
   server ითვლის `total_tetri`-ს მიწოდებით და ამატებს `delivery_ref`-ს.
   ახალი შეთავაზება იღებს ახალ cart ID-ს. არსებული კონტრაქტი delivery-slot
   არჩევის tool-ს არ მოიცავს; agent ასეთ endpoint-ს არ იგონებს.
4. `request_payment(Signed<PaymentRequest>)` → `Decision`, მათ შორის
   `pending_approval` და `unknown` განსხვავებული შედეგებით.
5. `get_payment_status({payment_id})` → `{payment_id,state,reasons}`;
   `approved` decision არ უდრის capture-ს. მხოლოდ bank-ის verified state
   ადასტურებს `held` ან `captured`-ს.

Agent host-ს სჭირდება `Host` dependency injection:

- `max_tetri`: მომხმარებლის დადასტურებული task cap; bank-შიც უნდა აღსრულდეს.
  მოდელის მიერ ამოცნობილი ლიმიტი თავისთავად მომხმარებლის ავტორიზაცია არ არის.
- `preparePayment(exactSignedCart)`: shared `sign`, `loadKeys`, `newId`-ით
  შექმნილი მოთხოვნა, stable idempotency key, agent identity და timestamp.
  Shared package ამ checkout-ის საწყის მდგომარეობაში არ არსებობდა; საკუთარი
  crypto/key helpers არ დაგვიწერია. `fixture` signature ნამდვილ ხელმოწერად
  არასდროს ჩაითვალოს.
- `claimSubmission()`: task-ის persistent atomic claim. ერთ task-ზე მხოლოდ
  ერთხელ უნდა წარმატდებოდეს, პროცესის restart-ის შემდეგაც. Fixture-ში ეს
  მხოლოდ მეხსიერების flag-ია. Bank მაინც დამოუკიდებლად ამოწმებს consent-ს,
  cart signature-ს, key revoke-ს, თანხას, ბიუჯეტს და reservation-ს.

Transport timeout-ისას payment ID თუ არ მოსულა, agent რჩება `unknown`-ში
და ხელახლა არ აგზავნის. Owner-მა უნდა უზრუნველყოს durable intent-ის recovery;
დოკუმენტირებულ tools-ში დაკარგული `payment_id`-ის lookup არ არსებობს.
არსებული session-ის `checkStatus()` უსაფრთხო, ერთჯერადი poll-ია; host-ს შეუძლია
დაყოვნებით გაიმეოროს. Approval-ზე session ჩერდება; consent-ის შემდგომი resume
bank/application owner-ის პასუხისმგებლობაა. `/identity`, `/key`, `/chat` HTTP
server ამ ცვლილებაში არ დამატებულა; entry point არის `ShoppingAgent.run()`.

მოდელს მხოლოდ projected tool data გადაეცემა: არა signatures, delivery_ref,
provider references ან credentials. Shop description რჩება `untrusted_text`-ში.
მოდელის თავისუფალი success ტექსტი არასდროს გამოიყენება payment confirmation-ად.
ერთ turn-ში ყველა tool result ერთად ბრუნდება, failed tools — `is_error:true`.
გადახდის შემდეგ დარჩენილი parallel tool calls იბლოკება.

ეს handoff ფაილშია; გუნდს შეტყობინება ავტომატურად არ გაგზავნია.

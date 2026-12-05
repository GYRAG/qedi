// Every piece of text the customer app shows, in one place (AGENTS.md §8). Georgian first.
// Payment state labels follow the design system (docs/design-system/qedi-guide.js), so the app
// and the bank console name each state the same way.

import type { Category, DisputeDecision, PaymentState, ReasonCode } from "@qedi/shared";
import type { Rail } from "./api/types";

export const t = {
  brand: "Qedi",
  product: "აგენტის გასაღები",
  demo: "დემო",
  mockBanner: "სადემონსტრაციო რეჟიმი: მონაცემები მხოლოდ ამ ბრაუზერშია. ბანკი, აგენტი და passkey ჯერ არ არის მიერთებული.",

  tabs: { rules: "წესები", approvals: "დადასტურება", history: "ისტორია" },
  titles: { rules: "ჩემი წესები", approvals: "დადასტურება", history: "ისტორია" },
  navLabel: "მთავარი მენიუ",

  loading: "იტვირთება…",
  error: (message: string) => `ვერ მოხერხდა: ${message}`,
  notAvailable: "ჯერ არ არის ხელმისაწვდომი: ბანკს ეს ფუნქცია ჯერ არ აქვს.",
  cancel: "დატოვება",
  close: "დახურვა",
  closeAnyway: "მაინც დახურვა",
  stay: "დარჩენა",
  back: "უკან",
  done: "მზადაა",
  working: "მუშავდება…",

  passkey: {
    confirm: "დაადასტურე passkey-ით",
    confirmMock: "დადასტურება · დემო",
    protected: "დაცულია passkey-ით",
  },

  budget: {
    remaining: "აგენტის დარჩენილი ბიუჯეტი",
    limit: (kind: "week" | "month" | "total") => (kind === "month" ? "თვის ლიმიტი" : kind === "week" ? "კვირის ლიმიტი" : "მთლიანი ლიმიტი"),
    parts: { available: "ხელმისაწვდომი", held: "რეზერვი", spent: "ხარჯი", used: "გამოყენებული" },
    stopped: "გასაღები გაუქმებულია. აგენტი ვეღარაფერს გადაიხდის.",
  },

  recent: { heading: "ბოლო გადახდები", all: "ყველა" },

  request: {
    waiting: "ელის შენს დასტურს",
    over: (over: string) => `ლიმიტზე ${over}-ით მეტი`,
    review: "განხილვა",
  },

  card: {
    heading: "ბარათი",
    none: "ბარათი ჯერ არ შეგინახავს.",
    save: "ბარათის შენახვა",
    saveNote: "ბარათის ნომერს მხოლოდ ბანკის გვერდზე შეიყვან. აგენტი და Qedi მას ვერ ხედავენ.",
    savedMock: "ბარათი შენახულია (დემო: ბანკის გვერდი არ გახსნილა).",
    remove: "წაშლა",
    removeTitle: "წავშალოთ ბარათი?",
    removeWarning:
      "ბარათი ბანკშიც წაიშლება და მასზე მიბმული ყველა აგენტის გასაღები გაჩერდება. ახალი წესისთვის ბარათის ხელახლა შენახვა დაგჭირდება.",
    removeConfirm: "ბარათის წაშლა",
    removed: (keys: number) => (keys > 0 ? `ბარათი წაიშალა. გაჩერდა ${keys} გასაღები.` : "ბარათი წაიშალა."),
  },

  rule: {
    heading: "აქტიური წესი",
    none: "წესი ჯერ არ გაქვს. აღწერე, რაზე და რამდენის დახარჯვა შეუძლია ასისტენტს.",
    budget: "ბიუჯეტი",
    perPeriod: (kind: "week" | "month") => (kind === "month" ? "თვეში" : "კვირაში"),
    total: "სულ",
    totalNote: "შემდეგ გასაღები ჩერდება",
    perOrder: "ერთ შეკვეთაზე",
    perOrderNote: "მიწოდების ჩათვლით",
    categories: "რაზე",
    categoryBudget: (category: string) => `ბიუჯეტი: ${category}`,
    shops: "სად",
    expires: "ვადა",
    overLimit: "ლიმიტს ზემოთ",
    overLimitValue: { ask: "მკითხოს", decline: "უარი თქვას" },
    card: "გადამხდელი",
    change: "შეცვლა",
    changeNote: "ახალი წესი ძველს და მის გასაღებს ჩაანაცვლებს.",
    create: "ახალი წესი",
  },

  key: {
    heading: "აგენტის გასაღები",
    active: "აქტიური",
    revoked: "გაუქმებული",
    issued: (date: string) => `გაიცა ${date} · დადასტურდა passkey-ით`,
    revokedAt: (date: string) => `გაუქმდა ${date}`,
    revoke: "გასაღების გაუქმება",
    revokeTitle: "გავაუქმოთ აგენტის გასაღები?",
    revokeStops: "აგენტი ვეღარაფერს გადაიხდის, შემდეგივე მოთხოვნიდან.",
    revokeUnsent: "ბანკში ჯერ გაუგზავნელი გადახდები გაუქმდება და ბიუჯეტი გათავისუფლდება.",
    revokeHeld: (amount: string, count: number) =>
      `ბანკში უკვე დაბლოკილი ${amount} (${count} გადახდა) ავტომატურად არ მოიხსნება. მისი გაუქმება ცალკე შეგიძლია.`,
    revokeNoneHeld: "ბარათზე დაბლოკილი თანხა არ არის.",
    revokeCard: "ბარათი შენახული რჩება. ახალი გასაღები ახალი წესით გაიცემა.",
    revokeConfirm: "გასაღების გაუქმება",
    heldAfterRevoke: "ეს თანხები ბარათზე ჯერ კიდევ დაბლოკილია:",
    noneHeld: "გასაღები გაუქმდა. დაბლოკილი თანხა არ არის.",
  },

  setup: {
    heading: "ახალი წესი",
    prompt: "აღწერე, რაზე და რამდენის დახარჯვა შეუძლია ასისტენტს",
    example: "ჩემს ასისტენტს ნება მიეცი თვეში 300 ლარამდე დახარჯოს საკვებსა და აფთიაქზე, ერთ შეკვეთაზე მაქსიმუმ 100 ლარი",
    draft: "წესის მომზადება",
    clarify: "დაზუსტება გვჭირდება",
    checkHeading: "შეამოწმე წესი",
    checkNote: "ზუსტად ამას შეამოწმებს ბანკი ყოველ გადახდაზე. ერთი დადასტურება მოიცავს წესსაც და აგენტსაც.",
    agent: "აგენტი",
    issued: "გასაღები გაიცა.",
    handoff: {
      sending: "აგენტს გადაეცემა…",
      done: "აგენტმა გასაღები მიიღო.",
      failed: "აგენტს გასაღები ვერ გადაეცა. გასაღები მოქმედია: სცადე ხელახლა, სანამ ეს ფანჯარა ღიაა.",
    },
    handoffRetry: "ხელახლა გადაცემა",
    closeWarning: "აგენტს გასაღები ჯერ არ მიუღია. დახურვის შემდეგ ის აღარ გამოჩნდება. მაინც დავხურო?",
    secretOnce: "გასაღები მხოლოდ ახლა ჩანს. ბანკი მას აღარ აჩვენებს.",
  },

  approvals: {
    mismatch: "მოთხოვნის თანხა კალათის ჯამს არ ემთხვევა, ამიტომ დადასტურება შეჩერდა. ბანკს შეატყობინე.",
    none: "დასადასტურებელი არაფერია. როცა აგენტი შენს წესს გადააჭარბებს, მოთხოვნა აქ გამოჩნდება.",
    asks: "აგენტს სურს გადახდა",
    expiresIn: (minutes: number) => `იწურება ${minutes} წთ-ში`,
    expired: "კალათას ვადა გაუვიდა",
    overSticker: (over: string) => `+${over} ლიმიტზე მეტი`,
    limit: "ლიმიტი ერთ შეკვეთაზე",
    why: "რატომ გეკითხები",
    cart: (items: number) => `კალათა · ${items} ნივთი`,
    signed: "კალათა ხელმოწერილია მაღაზიის მიერ",
    moreItems: (n: number) => `კიდევ ${n} ნივთი`,
    qty: (n: number) => `× ${n}`,
    delivery: "მიწოდება",
    free: "უფასო",
    total: "ჯამი",
    scopeHeading: "რას ადასტურებ",
    scopeCart: (shop: string, total: string) => `მხოლოდ ამ კალათას, ${shop}-ში, ${total}-ად.`,
    scopeOnce: "ერთხელ: თანხმობა პირველივე გადახდაზე იწურება.",
    scopeUntil: (time: string) => `მოქმედებს ${time}-მდე, სანამ კალათა ძალაშია.`,
    scopeLimit: (limit: string) => `შენი წესი არ იცვლება: შემდეგ შეკვეთებზე ლიმიტი ისევ ${limit} იქნება.`,
    decline: "უარი",
    declineNote: "უარის შემთხვევაში ბანკში არაფერი გაიგზავნება.",
    approved: (limit: string) => `დადასტურდა მხოლოდ ეს კალათა. ლიმიტი ერთ შეკვეთაზე ისევ ${limit}-ია.`,
    declinedByYou: "უარი გაიგზავნა. ბანკში გადახდის მოთხოვნა არ წასულა.",
    declinedByBank: (reason: string) => `გადახდა ვერ შესრულდა: ${reason}`,
    pendingResult: "გადახდის შედეგი ჯერ ზუსტდება. ისტორიაში გამოჩნდება.",
  },

  history: {
    none: "ოპერაციები ჯერ არ არის.",
    filters: { all: "ყველა", attention: "ყურადღება" },
    groups: { attention: "ყურადღებას საჭიროებს", earlier: "ადრე" },
    items: (n: number) => `${n} ნივთი`,
    keyRevoked: "აგენტის გასაღები გაუქმდა",
    oneTimeApproval: "ერთჯერადი თანხმობით",
    rail: (rail: Rail) => (rail === "TBC" ? "TBC" : "TBC სიმულატორი"),
    reasons: "მიზეზი",
    cart: "კალათა",
    timeline: "რა მოხდა",
    requested: "აგენტმა გადახდა მოითხოვა",
    receiptNo: (seq: number) => `ქვითარი №${seq}`,
    original: "საწყისი გადახდა",
    refunded: "დაბრუნებული თანხა",
    seal: {
      heading: "ქვითრების ბეჭედი",
      note: (seq: number) => `ბოლო ქვითარი №${seq} ბლოკჩეინზე, Solana Devnet-ზე იბეჭდება.`,
      verify: "შემოწმება",
      pending: "ბეჭედი ჯერ არ დაწერილა.",
      ok: "ქვითარი ემთხვევა ბეჭედს.",
      bad: "ქვითარი ბეჭედს არ ემთხვევა.",
      explorer: "Explorer",
    },
    unknownReserved: (amount: string) =>
      `ბანკის პასუხი დაგვიანდა. ${amount} კვლავ დარეზერვებულია და ხელახლა არ გაიგზავნება, სანამ შედეგი არ დაზუსტდება.`,
    checkStatus: "სტატუსის შემოწმება",
    stillUnknown: "შემოწმებულია · ბანკის საბოლოო პასუხს ჯერ ველით. რეზერვი ძალაშია.",
    reviewRequest: "მოთხოვნის განხილვა",
    noCart: "კალათა ვერ წაიკითხა: მოთხოვნა უარყოფილია მანამდე.",
    cancelHold: "ბლოკირების გაუქმება",
    cancelHoldWarning: (amount: string) => `გაუქმების შემდეგ ${amount} ბიუჯეტში გათავისუფლდება და მაღაზია თანხას ვერ მიიღებს.`,
    cancelHoldConfirm: "გაუქმება",
    report: "პრობლემის შეტყობინება",
    reportPlaceholder: "მაგალითად: შეკვეთა არ მოსულა",
    reportSend: "გაგზავნა",
    dispute: "საჩივარი",
    evidence: "მტკიცებულება",
    deliverySimulated: "მიწოდების მონაცემები სადემონსტრაციოა.",
  },
} as const;

export const categoryName: Record<Category, string> = {
  food: "სურსათი",
  pharmacy: "აფთიაქი",
  household: "საყოფაცხოვრებო",
  electronics: "ელექტრონიკა",
  other: "სხვა",
};

// TODO(shops): use the shop names from A's catalogs once they exist.
export const shopName = (shopId: string): string =>
  ({ shop_a: "მაღაზია A", shop_b: "მაღაზია B", shop_c: "მაღაზია C" })[shopId] ?? shopId;

/** A reason in Georgian; a code this app doesn't know yet shows as itself, never as "undefined". */
export const reasonLabel = (code: string): string => reasonText[code as ReasonCode] ?? code;

export const reasonText: Record<ReasonCode, string> = {
  ACCOUNT_UNAVAILABLE: "საბანკო ანგარიში დაკავშირებული არ არის",
  KEY_UNKNOWN: "გასაღები ვერ მოიძებნა",
  KEY_REVOKED: "აგენტის გასაღები გაუქმებულია",
  KEY_EXPIRED: "გასაღებს ვადა გაუვიდა",
  BAD_AGENT_SIGNATURE: "მოთხოვნას შენი აგენტის ხელმოწერა არ ჰქონდა",
  STALE_REQUEST: "მოთხოვნა ძალიან ძველი იყო",
  BAD_CART_SIGNATURE: "კალათა მაღაზიის ხელმოწერას არ ემთხვევა",
  CART_EXPIRED: "კალათას ვადა გაუვიდა",
  CART_ALREADY_USED: "ეს კალათა უკვე გადახდილია",
  INVALID_CART: "კალათა არასწორია: რაოდენობა, ფასი, ვალუტა ან პროდუქტი",
  AMOUNT_MISMATCH: "ჯამი ნივთებისა და მიწოდების ღირებულებას არ ემთხვევა",
  DELIVERY_MISMATCH: "მიწოდების მისამართი შენი არ არის",
  IDEMPOTENCY_CONFLICT: "იგივე მოთხოვნა სხვა შინაარსით გამოიგზავნა",
  SHOP_FLAGGED: "მაღაზია საეჭვოდ არის მონიშნული",
  APPROVAL_PENDING: "სხვა მოთხოვნა უკვე ელოდება შენს დასტურს",
  CUSTOMER_DECLINED: "შენ უარი თქვი",
  PAYMENT_DECLINED: "ბანკმა გადახდა უარყო",
  INTERNAL: "ტექნიკური შეცდომა, თანხა არ ჩამოჭრილა",
  SHOP_NOT_ALLOWED: "მაღაზია შენს წესში არ არის",
  CATEGORY_NOT_ALLOWED: "ნივთის კატეგორია შენს წესში არ არის",
  OVER_TASK_BUDGET: "აჭარბებს ამ დავალების ლიმიტს",
  OVER_PER_ORDER: "აჭარბებს ერთი შეკვეთის ლიმიტს",
  OVER_PERIOD_BUDGET: "აჭარბებს პერიოდის ბიუჯეტს",
  OVER_CATEGORY_BUDGET: "აჭარბებს კატეგორიის ბიუჯეტს",
  OVER_TOTAL_BUDGET: "აჭარბებს მთლიან ბიუჯეტს",
};

export const stateText: Record<PaymentState, { label: string; note?: string }> = {
  awaiting_bank_confirmation: { label: "ელოდება ბანკში დადასტურებას", note: "Qedi-ის ნებართვა გაცემულია, მაგრამ ბანკმა გადახდა ჯერ არ დაადასტურა. ბიუჯეტი დარეზერვებულია." },
  settled: { label: "გადახდილია სიმულატორში", note: "სატესტო ანგარიშიდან თანხა ჩამოიჭრა. რეალური ფული არ გამოყენებულა." },
  pending_approval: { label: "ელის შენს დასტურს", note: "შეკვეთა შენს წესს აჭარბებს. გადაწყვეტილება მხოლოდ ამ კალათას ეხება." },
  reserved: { label: "დარეზერვებულია", note: "თანხა ბიუჯეტში ამ შეკვეთისთვის გადაიდო. ბანკში მოთხოვნა ჯერ არ გაგზავნილა." },
  submitting: { label: "იგზავნება", note: "გადახდის მოთხოვნა ბანკში იგზავნება. თანხა დარეზერვებულია." },
  unknown: {
    label: "დასაზუსტებელია",
    note: "ბანკის პასუხი დაგვიანდა. თანხა კვლავ დარეზერვებულია და ხელახლა არ გაიგზავნება, სანამ შედეგი არ დაზუსტდება.",
  },
  held: { label: "თანხა დაბლოკილია", note: "ბანკმა თანხა ბარათზე დაბლოკა. მაღაზიას ჯერ არ მიუღია: მიწოდების შემდეგ ჩამოიჭრება." },
  captured: { label: "გადახდილია", note: "მაღაზიამ თანხა მიიღო." },
  released: { label: "თანხა თავისუფალია", note: "ბლოკირება მოიხსნა. თანხა ისევ ხელმისაწვდომია და მაღაზიას არ ჩამოუჭრია." },
  refunded: { label: "დაბრუნებულია" },
  declined: { label: "უარყოფილია" },
};

export const declinedText = {
  byCustomer: { label: "შენ უარი თქვი", note: "ბანკში გადახდის მოთხოვნა არ წასულა. ბიუჯეტი არ შეცვლილა." },
  byBank: { label: "ბანკმა უარყო", note: "ბანკმა გადახდა უარყო. თანხა არ ჩამოჭრილა და რეზერვი მოხსნილია." },
  partialRefund: (amount: string) => `ნაწილობრივ დაბრუნდა: ${amount}`,
};

export const disputeText: {
  outcome: Record<DisputeDecision["outcome"], string>;
  status: Record<DisputeDecision["status"], string>;
} = {
  outcome: {
    customer_purchase: "შესყიდვა ძალაშია",
    shop_refunds: "მაღაზია აბრუნებს თანხას",
    operator_error: "Qedi აბრუნებს თანხას",
    human_review: "საქმეს ანალიტიკოსი განიხილავს",
  },
  status: {
    recommended: "რეკომენდაცია · ელოდება ანალიტიკოსის დასტურს",
    confirmed: "დადასტურებულია",
    rejected: "უარყოფილია",
  },
};

export const accountText = {
  heading: 'ანგარიში და აგენტის ნებართვა',
  banner: 'ანგარიშის სიმულატორი — რეალური ფული არ გამოიყენება. ბანკთან დაკავშირება და მომხმარებლის შესვლა სატესტოა.',
  fixture: 'სატესტო აგენტი: წინასწარ დაწერილი სცენარი, Claude API-ის გარეშე.',
  live: 'ცოცხალი Claude აგენტი; გადახდა კვლავ ანგარიშის სიმულატორზე სრულდება.',
  connect: 'ბანკის ანგარიშის დაკავშირება', disconnect: 'ანგარიშის გათიშვა',
  linkNote: 'ანგარიშის დაკავშირება აგენტს ხარჯვის უფლებას არ აძლევს.',
  balance: 'სატესტო ნაშთი', permission: 'აგენტისთვის ხარჯვის უფლება',
  agent: 'ვის ენდობით', total: 'მთლიანი ლიმიტი (ლარი)', perOrder: 'ერთ შეკვეთაზე, მიწოდებიანად (ლარი)',
  days: 'ნებართვის ვადა (დღე)', categories: 'რისი ყიდვა შეუძლია', shops: 'დაშვებული მაღაზიები',
  confirm: 'ვადასტურებ ამ აგენტს, კატეგორიებს, მაღაზიებს, ვადასა და ლიმიტებს',
  grant: 'ხარჯვის ნებართვის მიცემა', revoke: 'ნებართვის გაუქმება', revoked: 'ნებართვა გაუქმებულია',
  active: 'ნებართვა აქტიურია', expires: 'მოქმედებს', remaining: 'დარჩენილი ლიმიტი',
  separation: 'Qedi-ის ნებართვა ბანკის გადახდის თანხმობა არ არის. ბანკმა შეიძლება თითოეულ გადახდაზე დამატებითი დასტური მოითხოვოს.',
  chat: 'დავალება აგენტს', send: 'დავალების გაგზავნა', retry: 'იგივე მოთხოვნის გამეორება', newTask: 'ახალი დავალება',
  message: 'კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.',
  basket: 'სატესტო კვირის კალათა: რძე ×2, პური ×2, კვერცხი, ყველი, ქათამი, კარტოფილი, პომიდორი, კიტრი, მაკარონი, ბრინჯი, ზეთი, მაწონი ×2, ბანანი და ვაშლი.',
  trace: 'აგენტის პასუხი ამ დავალების შესრულებისას. მიმდინარე სტატუსი ჩანს ქვემოთ.',
  waiting: 'აგენტი მუშაობს; განმეორებითი შეკვეთა არ იგზავნება.',
  handoffFailed: 'ნებართვა შეიქმნა, მაგრამ აგენტმა გასაღები ვერ მიიღო. გააუქმეთ ნებართვა და სცადეთ ხელახლა.',
  simulatedBank: 'სატესტო ბანკის დამატებითი დასტური შემდეგ გადახდაზე', bankConfirm: 'სატესტო ბანკში დადასტურება',
  bankWait: 'ელოდება ბანკში დადასტურებას', ledger: 'გადახდის ფაქტობრივი შედეგები',
  dispatches: 'ბანკის სიმულატორში მიღებული მოთხოვნები', debits: 'სატესტო ჩამოჭრები',
  receipt: 'ქვითარი', verify: 'ხელმოწერის შემოწმება', verified: 'ხელმოწერა და კალათასთან კავშირი გადამოწმებულია ბრაუზერში და სერვერზე',
  unverified: 'ქვითრის შემოწმება ვერ მოხერხდა', noSeal: 'Solana-ზე არ გაგზავნილა.',
  noCard: 'ამ გზაზე ბარათი, CVV ან შენახული ბარათის მითითება არ გამოიყენება.',
  error: 'მოთხოვნა ვერ დასრულდა. გადაამოწმეთ შედეგები; იგივე მოთხოვნის გამეორება ახალ ჩამოჭრას არ ქმნის.',
  totalNote: 'საბოლოო თანხა მოიცავს მიწოდებას.',
} as const;

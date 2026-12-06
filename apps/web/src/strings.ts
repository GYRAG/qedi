// Every piece of text the customer app shows, in one place (AGENTS.md §8). Georgian first.
// Payment state labels follow the design system (docs/design-system/qedi-guide.js), so the app
// and the bank console name each state the same way.

import type { AuditEvent, Category, DisputeDecision, PaymentState, ReasonCode } from "@qedi/shared";
import type { Rail } from "./api/types";

export const t = {
  brand: "Qedi",
  product: "აგენტის გასაღები",
  demo: "დემო",
  shoppingAgent: "სავაჭრო აგენტი",
  tryAgain: "მოქმედება ვერ დასრულდა. სცადე ხელახლა.",
  mockBanner: "სადემონსტრაციო რეჟიმი: მონაცემები მხოლოდ ამ ბრაუზერშია. ბანკი, აგენტი და წვდომის გასაღები ჯერ არ არის მიერთებული.",

  tabs: { rules: "წესები", agent: "აგენტი", approvals: "დადასტურება", history: "ისტორია" },
  titles: { rules: "ჩემი წესები", agent: "აგენტი", approvals: "დადასტურება", history: "ისტორია" },
  navLabel: "მთავარი მენიუ",
  // The header's theme switch: a group of two buttons, the current one pressed.
  theme: { group: "თემა", light: "ნათელი თემა", dark: "მუქი თემა" },

  loading: "იტვირთება…",
  error: (message: string) => `ვერ მოხერხდა: ${message}`,
  notAvailable: "ეს მოქმედება ახლა მიუწვდომელია.",
  cancel: "დატოვება",
  close: "დახურვა",
  closeAnyway: "მაინც დახურვა",
  stay: "დარჩენა",
  back: "უკან",
  done: "მზადაა",
  working: "მუშავდება…",

  passkey: {
    confirm: "დაადასტურე წვდომის გასაღებით",
    confirmMock: "დადასტურება · დემო",
    protected: "დაცულია წვდომის გასაღებით",
    // The fallback while the bank has no passkey routes (AGENTS.md, cut order).
    confirmPlain: "დაადასტურე",
    fallback: "ამ მოქმედებას შენი თანხმობა სჭირდება.",
    fallbackChip: "წვდომის გასაღების გარეშე",
    // The bank refused the confirmation; pressing the button again asks for a fresh one.
    required: "ბანკი ამ ნაბიჯზე წვდომის გასაღებს ითხოვს. დაადასტურე ხელახლა.",
    invalid: "დადასტურება ვერ შემოწმდა: ის ერთჯერადია და 5 წუთი მოქმედებს. დაადასტურე ხელახლა.",
    cancelled: "წვდომის გასაღების ფანჯარა დაიხურა ან დრო ამოიწურა. სცადე ხელახლა.",
  },

  // Sign-in and the account's passkeys (prototype: the bank's session routes are not in AGENTS.md §5 yet).
  account: {
    headline: ["შენ ადგენ ლიმიტს.", "Qedi პოულობს შეთავაზებას."],
    signInLead: "აგენტი შენი წესით ყიდულობს. ყოველ გადახდას ბანკი ამოწმებს.",
    signInTitle: "შესვლა",
    firstTime: "პირველად ხარ აქ?",
    returning: "უკვე გაქვს წვდომის გასაღები?",
    withPasskey: "წვდომის გასაღებით შესვლა",
    withDemo: "დემოში შესვლა",
    // MOCK: stands in for the bank's own sign-in.
    demoNote: "დემო რეჟიმი · რეალური თანხა არ ჩამოიჭრება.",
    passkeyNote: "მოწყობილობის განბლოკვით შეხვალ, პაროლის გარეშე. გასაღები ამ მოწყობილობაზე ან ტელეფონზე ინახება.",
    cancelled: "წვდომის გასაღებით შესვლა არ დასრულდა: ფანჯარა დაიხურა, დრო ამოიწურა ან ამ მოწყობილობაზე გასაღები ვერ მოიძებნა.",
    cancelledHint: "სცადე ხელახლა. თუ გასაღები ჯერ არ გაქვს, შედი დემო მომხმარებლით და დაამატე.",
    invalid: "ბანკმა გასაღები ვერ შეამოწმა, ან მოთხოვნას ვადა გაუვიდა. სცადე ხელახლა.",
    unsupported: "ეს ბრაუზერი წვდომის გასაღებს არ უჭერს მხარს. შედი დემო მომხმარებლით.",
    // The bank runs with the labelled demo button (`--demo-confirmation`): its passkey routes are off.
    offSignIn: "გასაგრძელებლად აირჩიე „დემოში შესვლა“.",
    offAdd: "ამ დემოში წვდომის გასაღები გამორთულია: წესს და დასტურს სატესტო ღილაკით ადასტურებ.",
    retry: "ხელახლა ცდა",
    expired: "სესია დასრულდა. შედი ხელახლა.",
    unreachable: "ბანკთან კავშირი ვერ დამყარდა. სცადე ხელახლა.",

    // "ჩემი პროფილი" is the customer's own profile; "საბანკო ანგარიში" stays for bank connections.
    menu: "ჩემი პროფილი",
    heading: "ჩემი პროფილი",
    customer: "მომხმარებელი",
    demoCustomer: "დემო მომხმარებელი",
    signedInWith: "ახლა შესული ხარ",
    method: { passkey: "წვდომის გასაღებით", demo: "დემო შესვლით" },
    methodsHeading: "შესვლის მეთოდები",
    methodDemo: "დემო შესვლა",
    methodDemoNote: "დემო პროფილი",
    methodPasskey: "წვდომის გასაღები",
    passkeyCount: (n: number) => (n === 0 ? "ჯერ არ დაგიმატებია" : n === 1 ? "1 გასაღები" : `${n} გასაღები`),
    add: "წვდომის გასაღების დამატება",
    addNote: "გასაღები შენს პროფილს დაემატება. შემდეგ ჯერზე მისით შეხვალ, პაროლის გარეშე.",
    added: "წვდომის გასაღები დაემატა. შემდეგ ჯერზე მისით შეგიძლია შესვლა.",
    addCancelled: "გასაღების დამატება არ დასრულდა: ფანჯარა დაიხურა ან დრო ამოიწურა.",
    addExists: "ამ მოწყობილობაზე შენი წვდომის გასაღები უკვე არის.",
    reauthTitle: "ჯერ დაადასტურე, რომ ეს შენ ხარ",
    reauthNote: "გასაღების დასამატებლად ბოლო 5 წუთში უნდა იყო შესული.",
    reauthPasskeyNote: "კიდევ ერთი გასაღების დასამატებლად ჯერ შედი უკვე დამატებული წვდომის გასაღებით.",
    reauthPasskey: "დადასტურება წვდომის გასაღებით",
    reauthDemo: "ხელახლა შესვლა დემო მომხმარებლით",
    signOut: "გასვლა",
  },

  budget: {
    remaining: "აგენტის დარჩენილი ბიუჯეტი",
    limit: (kind: "week" | "month" | "total") => (kind === "month" ? "თვის ლიმიტი" : kind === "week" ? "კვირის ლიმიტი" : "მთლიანი ლიმიტი"),
    perOrder: "ერთ შეკვეთაზე მაქსიმუმ",
    parts: { available: "ხელმისაწვდომი", held: "რეზერვი", spent: "ხარჯი", used: "გამოყენებული" },
    stopped: "გასაღები გაუქმებულია. აგენტი ვეღარაფერს გადაიხდის.",
  },

  overview: {
    clear: "ყველაფერი წესრიგშია",
    clearNote: "ახალი დასადასტურებელი მოთხოვნა არ არის.",
    waiting: (n: number) => "შენს დასტურს ელის " + n + " მოთხოვნა",
    unresolved: (n: number) => "დასაზუსტებელია " + n + " გადახდა",
    held: (n: number) => "მიწოდებას ელის " + n + " შეკვეთა",
    accountLinked: "კავშირი აქტიურია",
    view: "ნახვა",
  },

  recent: { heading: "ბოლო გადახდები", all: "ყველა" },

  request: {
    waiting: "ელის შენს დასტურს",
    over: (over: string) => `ლიმიტზე ${over}-ით მეტი`,
    review: "განხილვა",
  },

  card: {
    heading: "მიბმული ანგარიში",
    none: "ანგარიში ჯერ არ არის მიბმული.",
    save: "ანგარიშის მიბმა",
    saveNote: "მიბმა აგენტს ხარჯვის უფლებას არ აძლევს — ამისთვის წესი უნდა დაადასტურო.",
    savedMock: "ანგარიში მიბმულია.",
    remove: "კავშირის გაუქმება",
    removeTitle: "გავაუქმოთ ანგარიშთან კავშირი?",
    removeWarning:
      "კავშირი გაუქმდება და ამ ანგარიშთან დაკავშირებული ყველა აქტიური აგენტის გასაღები გაჩერდება. აგენტი ახალ გადახდას ვეღარ დაიწყებს. ახალი წესისთვის ანგარიშის ხელახლა მიბმა დაგჭირდება.",
    removeConfirm: "კავშირის გაუქმება",
    removed: (keys: number) => (keys > 0 ? `კავშირი გაუქმდა. გაჩერდა ${keys} გასაღები.` : "კავშირი გაუქმდა."),
  },

  rule: {
    heading: "აქტიური წესი",
    noneTitle: "წესი ჯერ არ გაქვს",
    noneLead: "აგენტი მხოლოდ შენი წესით იხდის. დასაწყებად ორი ნაბიჯია:",
    stepCard: "მიაბი გადახდის წყარო.",
    stepCardDone: (masked: string) => `ანგარიში მიბმულია · ${masked}`,
    stepRule: "შექმენი წესი და მიუთითე, რის ყიდვა შეუძლია აგენტს და რამდენის დახარჯვა შეუძლია.",
    budget: "ბიუჯეტი",
    perPeriod: (kind: "week" | "month") => (kind === "month" ? "თვეში" : "კვირაში"),
    total: "მთლიანი ბიუჯეტი",
    totalNote: "შემდეგ გასაღები ჩერდება",
    perOrder: "ერთ შეკვეთაზე",
    perOrderNote: "მიწოდების ჩათვლით",
    categories: "რაზე",
    categoryBudget: (category: string) => `ბიუჯეტი: ${category}`,
    shops: "სად",
    expires: "ვადა",
    overLimit: "თუ შეკვეთა წესს სცდება",
    overLimitValue: { ask: "ბანკი ჯერ შენ გკითხავს", decline: "ბანკი უარს ეტყვის" },
    card: "მიბმული ანგარიში",
    change: "შეცვლა",
    changeNote: "ახალი წესი ძველს და მის გასაღებს ჩაანაცვლებს.",
    create: "წესის შექმნა",
  },

  key: {
    heading: "აგენტის გასაღები",
    active: "აქტიური",
    revoked: "გაუქმებული",
    // Names only the method this browser saw confirm this rule; nothing when it doesn't know.
    issued: (date: string, method?: "passkey" | "button" | "demo") =>
      `გაიცა ${date}` +
      (method === "passkey" ? " · დადასტურდა წვდომის გასაღებით" : method === "button" ? " · დადასტურდა ღილაკით" : method === "demo" ? " · დემო დადასტურება" : ""),
    revokedAt: (date: string) => `გაუქმდა ${date}`,
    revoke: "გასაღების გაუქმება",
    revokeTitle: "გავაუქმოთ აგენტის გასაღები?",
    revokeStops: "აგენტი ვეღარაფერს გადაიხდის, შემდეგივე მოთხოვნიდან.",
    revokeUnsent: "ბანკში ჯერ გაუგზავნელი გადახდები გაუქმდება და ბიუჯეტი გათავისუფლდება.",
    revokeHeld: (amount: string, count: number) =>
      `ბანკში უკვე დაბლოკილი ${amount} (${count} გადახდა) ავტომატურად არ მოიხსნება. მისი გაუქმება ცალკე შეგიძლია.`,
    revokeNoneHeld: "დაბლოკილი თანხა არ არის.",
    revokeCard: "ანგარიში მიბმული რჩება. ახალი გასაღები ახალი წესით გაიცემა.",
    revokeConfirm: "გასაღების გაუქმება",
    heldAfterRevoke: "ეს თანხები ჯერ კიდევ დაბლოკილია:",
    noneHeld: "გასაღები გაუქმდა. დაბლოკილი თანხა არ არის.",
  },

  setup: {
    heading: "ახალი წესი",
    prompt: "აღწერე, რაზე და რამდენის დახარჯვა შეუძლია აგენტს",
    example: "მაგალითად: თვეში 300 ლარი საკვებსა და აფთიაქზე, ერთ შეკვეთაზე მაქსიმუმ 100 ლარი",
    // The rehearsal model accepts these two texts word for word; the live model reads them like any other.
    suggestions: [
      "სურსათზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე მკითხე.",
      "სურსათზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.",
    ],
    suggestionsLabel: "ან აირჩიე მზა წესი",
    draft: "წესის მომზადება",
    clarify: "დაზუსტება გვჭირდება",
    allowance: "აგენტის სრული ბიუჯეტი",
    maximum: "მაქსიმუმ",
    consequence: "დადასტურებით აგენტს ამ წესის ფარგლებში ხარჯვის უფლებას აძლევ.",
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
    closeWarning: "აგენტმა წესი ჯერ ვერ მიიღო. გადაცემის ხელახლა საცდელად დარჩი ამ გვერდზე.",

  },

  chat: {
    samePayment: "იგივე გადახდა · ახალი შეკვეთა არ შექმნილა",
    steps: "აგენტის ნაბიჯები",
    savedAnswer: "აგენტის შენახული პასუხი",
    receipt: "ქვითრის ნახვა",
    orderReference: "გადახდა",
    receiptReference: "ქვითარი",
    replayed: "იმავე დავალების შენახული პასუხი · მიმდინარე სტატუსი ქვემოთაა.",
    originalDecision: "თავდაპირველი პასუხი",
    retrySame: "იმავე დავალების უსაფრთხოდ გამეორება",
    intro: "რისი შეძენა გინდა? მიუთითე ნივთი და ბიუჯეტი.",
    suggestion: "კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.",
    exampleLabel: "სცადე ეს მოთხოვნა",
    guardrail: "აგენტი შენი წესის ფარგლებში ყიდულობს. გადახდამდე თანხას ბანკი ამოწმებს.",
    label: "შეტყობინება აგენტს",
    placeholder: "რა გჭირდება და რა თანხის ფარგლებში?",
    send: "გაგზავნა",
    reset: "თავიდან დაწყება",
    you: "შენ",
    agent: "აგენტი",
    working: "აგენტი მუშაობს…",
    cut: "კავშირი აგენტთან გაწყდა. თუ გადახდა დაიწყო, მის შედეგს ისტორიაში ნახავ.",
    noKey: "აგენტს გასაღები ჯერ არ აქვს. ჯერ შექმენი წესი „წესების“ გვერდზე.",
    busy: "აგენტი ჯერ წინა შეტყობინებაზე მუშაობს. დაელოდე და სცადე თავიდან.",
    decision: {
      approved: "ბანკმა გადახდა დაამტკიცა",
      approvedNote: "თანხა დაბლოკილია. მაღაზია მას მიწოდების შემდეგ მიიღებს.",
      pending: "ბანკი შენს დადასტურებას ელის",
      pendingNote: "კალათა შენს წესს აჭარბებს. გადახდა მხოლოდ შენი დადასტურების შემდეგ წავა.",
      unknown: "შედეგი ჯერ უცნობია",
      unknownNote: "ბანკი შედეგს ამოწმებს. თანხა დარეზერვებულია და აგენტი ხელახლა არ გადაიხდის.",
      declined: "ბანკმა გადახდა უარყო",
    },
    why: "მიზეზი",
    now: "ახლა",
    openPayment: "შეკვეთის ნახვა",
    openApprovals: "დადასტურებაზე გადასვლა",
    basketItems: (n: number) => `კალათის შიგთავსი · ${n} ნივთი`,
    task: {
      add: "ლიმიტი ამ დავალებაზე",
      heading: "ლიმიტი ამ დავალებაზე",
      note: "აგენტი ამ დავალებაზე მეტს ვერ დახარჯავს. ლიმიტი მხოლოდ ავიწროებს შენს წესს, ამიტომ passkey არ სჭირდება.",
      amount: "თანხა, ₾",
      amountPlaceholder: "მაგ. 60",
      hours: "ვადა",
      hour: (n: number) => (n === 1 ? "1 საათი" : `${n} საათი`),
      categories: "მხოლოდ ეს კატეგორიები (არასავალდებულო)",
      set: "დაწესება",
      cancel: "გაუქმება",
      change: "შეცვლა",
      replaces: "ახალი ლიმიტი ძველს ჩაანაცვლებს და ნულიდან დაიწყებს თვლას.",
      active: (left: string, max: string) => `ამ დავალებაზე დარჩა ${left}, ${max}-დან`,
      until: (time: string) => `მოქმედებს ${time}-მდე`,
      only: (names: string) => `მხოლოდ: ${names}`,
      badAmount: "ჩაწერე თანხა ლარებში, მაგალითად 60 ან 42.50.",
      noKey: "აქტიური გასაღები არ არის. ჯერ შექმენი წესი „წესების“ გვერდზე.",
    },
  },

  // The agent's offers side by side, against the limit the bank checks. Numbers come from the bank's carts and
  // limits as the agent received them, never from the agent's prose.
  offers: {
    heading: "შეთავაზებები",
    limit: "აქტიური ლიმიტი",
    binding: {
      per_order: "ერთ შეკვეთაზე, მიწოდების ჩათვლით",
      total: "დარჩენილი ბიუჯეტიდან",
      period: (kind: "week" | "month") => (kind === "month" ? "ამ თვის დარჩენილი ბიუჯეტიდან" : "ამ კვირის დარჩენილი ბიუჯეტიდან"),
      task: "ამ დავალების ლიმიტიდან",
    },
    budgetLeft: (amount: string) => `დარჩენილი ბიუჯეტი: ${amount}`,
    columns: { shop: "მაღაზია", basket: "კალათა", delivery: "მიწოდება", total: "ჯამი" },
    fits: (left: string) => `ლიმიტში ჯდება · ${left} რჩება`,
    exactly: "ლიმიტში ჯდება · ზუსტად ლიმიტზეა",
    over: (over: string) => `ლიმიტს ${over}-ით აჭარბებს`,
    ask: "საჭიროა შენი დადასტურება",
    decline: "ამ წესით ბანკი არ გადაიხდის",
    chosen: "აგენტის არჩევანი",
    comparing: "აგენტი ფასებს ადარებს…",
  },

  approvals: {
    alreadyAnswered: "ეს მოთხოვნა უკვე დამუშავებულია ან მისი ვადა ამოიწურა. სიიდან მოიხსნა.",
    mismatch: "მოთხოვნის თანხა კალათის ჯამს არ ემთხვევა, ამიტომ დადასტურება შეჩერდა. ბანკს შეატყობინე.",
    none: "ახალი მოთხოვნა არ არის",
    emptyNote: "თუ შენს წესს დამატებითი დასტური სჭირდება, აგენტის მოთხოვნა აქ გამოჩნდება.",
    backToAgent: "აგენტთან დაბრუნება",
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
    scopeCart: (shop: string, total: string) => `მხოლოდ ამ კალათას: ${shop}, ${total}.`,
    scopeOnce: "ერთხელ: თანხმობა პირველივე გადახდაზე იწურება.",
    scopeUntil: (time: string) => `მოქმედებს ${time}-მდე, სანამ კალათა ძალაშია.`,
    scopeLimit: (limit: string) => `შენი წესი არ იცვლება: შემდეგ შეკვეთებზე ლიმიტი ისევ ${limit} იქნება.`,
    decline: "უარი",
    declineNote: "უარის შემთხვევაში ბანკში არაფერი გაიგზავნება.",
    approve: "გაგრძელება",
    confirmHeading: "შენ ადასტურებ ერთ გადახდას",
    confirmShop: "მაღაზია",
    confirmAmount: "თანხა, მიწოდების ჩათვლით",
    confirmOver: (limit: string) => `ლიმიტზე მეტი (ლიმიტი ${limit})`,
    confirmNote: "დადასტურების შემდეგ ბანკი თანხას ანგარიშზე დაბლოკავს. მაღაზია მას მიწოდების შემდეგ მიიღებს.",
    confirmBack: "უკან",
    confirmStill: "შეკვეთა ისევ შენს პასუხს ელის. ბანკში არაფერი გაგზავნილა.",
    retry: "ხელახლა ცდა",
    approved: (shop: string, amount: string, limit: string) =>
      `დადასტურდა. ბანკმა ${amount} ანგარიშზე დაბლოკა: ${shop} თანხას მიწოდების შემდეგ მიიღებს. ლიმიტი ერთ შეკვეთაზე ისევ ${limit}-ია.`,
    openPayment: "შეკვეთის ნახვა",
    declinedByYou: "უარი გაიგზავნა. ბანკში გადახდის მოთხოვნა არ წასულა.",
    declinedByBank: (reason: string) => `გადახდა ვერ შესრულდა: ${reason}`,
    pendingResult: "გადახდის შედეგი ჯერ ზუსტდება. ისტორიაში გამოჩნდება.",
  },

  history: {
    receiptDetails: "ქვითრის მონაცემები",
    paymentId: "გადახდის ID",
    receiptId: "ქვითრის ID",
    cartId: "კალათის ID",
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
      note: (seq: number) => `ბოლო ქვითარი №${seq}. შეამოწმე ბანკის ხელმოწერა. Solana-ზე ბეჭედი ამ დემოში არ იწერება.`,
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
    reportErrors: {
      NOT_DISPUTABLE: "ამ გადახდაზე საჩივარი ვერ შეიტანება: მხოლოდ დაბლოკილ ან გადახდილ თანხაზეა შესაძლებელი.",
      DISPUTE_EXISTS: "ამ გადახდაზე საჩივარი უკვე შეტანილია.",
    } as Record<string, string>,
    dispute: "საჩივარი",
    evidence: "მტკიცებულება",
    deliverySimulated: "მიწოდების მონაცემები სადემონსტრაციოა.",
    // The shop's last delivery event on this payment. Simulated in the demo, and labelled so.
    delivery: {
      delivered: "მაღაზიამ შეგვატყობინა: შეკვეთა მიტანილია",
      failed: "მაღაზიამ შეგვატყობინა: შეკვეთა ვერ მოიტანა",
      wrong_item: "მაღაზიამ შეგვატყობინა: სხვა ნივთი გამოიგზავნა",
    },
    deliveryDemo: "სიმულაცია",
  },
} as const;

export const categoryName: Record<Category, string> = {
  food: "სურსათი",
  pharmacy: "აფთიაქი",
  household: "საყოფაცხოვრებო",
  electronics: "ელექტრონიკა",
  other: "სხვა",
};

// MOCK: the demo shops' names, as services/shops/src/catalog.ts names them. Real: the name from the shop's own data.
export const shopName = (shopId: string): string =>
  ({ shop_a: "სუპერმარკეტი „ბაზარი“", shop_b: "მარკეტი „ფოთოლი“", shop_c: "„ექსპრეს მარკეტი“" })[shopId] ?? shopId;

/** A reason in Georgian; a code this app doesn't know yet shows as itself, never as "undefined". */
export const reasonLabel = (code: string): string => reasonText[code as ReasonCode] ?? code;

export const reasonText: Record<ReasonCode, string> = {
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
  pending_approval: { label: "ელის შენს დასტურს", note: "შეკვეთა შენს წესს აჭარბებს. გადაწყვეტილება მხოლოდ ამ კალათას ეხება." },
  reserved: { label: "დარეზერვებულია", note: "თანხა ბიუჯეტში ამ შეკვეთისთვის გადაიდო. ბანკში მოთხოვნა ჯერ არ გაგზავნილა." },
  submitting: { label: "იგზავნება", note: "გადახდის მოთხოვნა ბანკში იგზავნება. თანხა დარეზერვებულია." },
  unknown: {
    label: "დასაზუსტებელია",
    note: "ბანკის პასუხი დაგვიანდა. თანხა კვლავ დარეზერვებულია და ხელახლა არ გაიგზავნება, სანამ შედეგი არ დაზუსტდება.",
  },
  held: { label: "თანხა დაბლოკილია", note: "ბანკმა თანხა დაბლოკა. მაღაზიას ჯერ არ მიუღია: მიწოდების შემდეგ ჩამოიჭრება." },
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
  forCustomer: Record<DisputeDecision["outcome"], string>;
  pending: string;
  details: string;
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
  // The customer's own explanation of each outcome. The bank's reasoning is for the analyst; it opens on request.
  forCustomer: {
    customer_purchase: "ჩანაწერებით შესყიდვა შენი წესის ფარგლებში იყო და მაღაზიამ მიწოდება დაადასტურა, ამიტომ თანხა არ ბრუნდება.",
    shop_refunds: "მაღაზიამ შეკვეთა ვერ მოიტანა ან სხვა ნივთი გამოგზავნა, ამიტომ თანხას მაღაზია აბრუნებს.",
    operator_error: "გადახდა შენს წესს სცდებოდა და შენი დასტური არ ჰქონდა. ეს ჩვენი შემოწმების შეცდომაა, ამიტომ თანხას Qedi აბრუნებს.",
    human_review: "ჩანაწერები საკმარისი ან თანმიმდევრული არ არის, ამიტომ საქმეს ადამიანი განიხილავს.",
  },
  pending: "თანხა მხოლოდ ანალიტიკოსის დადასტურების შემდეგ მოძრაობს.",
  details: "ბანკის დასაბუთება და მტკიცებულება",
};

/** The bank console (/console), for the bank's analysts. */
export const consoleText = {
  title: "ბანკის კონსოლი",
  customerApp: "მომხმარებლის აპი",
  simulator: "სიმულატორი",
  // The customer app speaks to the customer ("waiting for you"); the console speaks about them.
  states: {
    pending_approval: "ელის მომხმარებლის დასტურს",
    declinedByCustomer: "მომხმარებელმა უარი თქვა",
  },
  // Reasons the customer app words to the customer ("your rule"), worded about them.
  reasons: {
    BAD_AGENT_SIGNATURE: "მოთხოვნას აგენტის ხელმოწერა არ ჰქონდა",
    DELIVERY_MISMATCH: "მიწოდების მისამართი მომხმარებლისა არ არის",
    APPROVAL_PENDING: "სხვა მოთხოვნა უკვე ელოდება მომხმარებლის დასტურს",
    CUSTOMER_DECLINED: "მომხმარებელმა უარი თქვა",
    SHOP_NOT_ALLOWED: "მაღაზია წესში არ არის",
    CATEGORY_NOT_ALLOWED: "ნივთის კატეგორია წესში არ არის",
  } as Partial<Record<ReasonCode, string>>,
  live: "პირდაპირ",
  offline: "კავშირი გაწყდა, ვცდილობ ხელახლა…",
  attention: {
    heading: "ყურადღება სჭირდება",
    none: "უცნობი გადახდა, ღია დავა და მონიშნული მაღაზია არ არის.",
  },
  unknown: {
    heading: "უცნობი შედეგი",
    note: "TBC-ის პასუხი დაიკარგა. თანხა დარეზერვებულია და ხელახლა არაფერი იგზავნება. ჩვეულებრივ, TBC-ის შეტყობინება გადახდას თავად ასწორებს. ეს ფორმა იმ შემთხვევისთვისაა, როცა შეტყობინებაც დაიკარგა.",
    outcome: "რა აჩვენა TBC-მ",
    held: "თანხა დაბლოკილია (held)",
    declined: "უარყოფილია (declined)",
    payId: "TBC-ის გადახდის ID",
    payIdHint:
      "ორივე შედეგს TBC-ის ჩანაწერი სჭირდება: ბანკი შეადარებს თანხას, ვალუტას და სტატუსს. ჩანაწერის გარეშე გადახდა უცნობად რჩება და თანხა დარეზერვებულია.",
    submit: "შედეგის ჩაწერა",
    done: (state: string) => `ჩაიწერა: ${state}`,
  },
  errors: {
    RECORD_MISMATCH: "TBC-ის ჩანაწერი ამ შედეგს არ ადასტურებს. არაფერი შეცვლილა.",
    RAIL_UNAVAILABLE: "TBC-ის ჩანაწერი ვერ წავიკითხე. არაფერი შეცვლილა, სცადე ხელახლა.",
    TBC_PAYMENT_TAKEN: "ეს TBC-ის გადახდა უკვე სხვა გადახდას ეკუთვნის.",
    ILLEGAL_TRANSITION: "გადახდა უკვე აღარ არის უცნობი. სია განახლდა.",
    INVALID_REQUEST: "შედეგს TBC-ის გადახდის ID სჭირდება.",
    DISPUTE_CLOSED: "ამ დავას უკვე უპასუხეს. სია განახლდა.",
    RAIL_DECLINED: "TBC-მ თანხის დაბრუნებაზე უარი თქვა. დავა ღია რჩება.",
    RAIL_UNCERTAIN: "TBC-მ დაბრუნება არ დაადასტურა. არაფერი შეცვლილა, სცადე ხელახლა.",
  } as Record<string, string>,
  flagged: {
    heading: "მონიშნული მაღაზიები",
    note: "მონიშნულ მაღაზიაში გადახდა ყოველთვის უარყოფილია. მონიშვნა მოხსენი მხოლოდ მაშინ, თუ ის მცდარია.",
    unflag: "მონიშვნის მოხსნა",
    confirm: "მოხსნის შემდეგ აგენტი ამ მაღაზიაში ისევ შეძლებს ყიდვას.",
    // What the shop-data filter found (services/bank/src/ai/shop-filter.ts), and which layer found it.
    kinds: {
      instruction_to_agent: "აგენტისთვის მიცემული ინსტრუქცია",
      fake_authorization: "ყალბი ნებართვა",
      pressure_to_pay: "გადახდისკენ ზეწოლა",
      data_request: "მონაცემების მოთხოვნა",
      other: "საეჭვო ტექსტი",
    },
    by: { rules: "კოდის წესები", model: "Claude" },
  },
  disputes: {
    heading: "დავები ანალიტიკოსის პასუხს ელიან",
    note: "რეკომენდაცია ბანკის წესების ცხრილიდანაა. თანხა მხოლოდ შენი დადასტურების შემდეგ მოძრაობს.",
    customerSays: "მომხმარებლის სიტყვები",
    recommendation: "რეკომენდაცია",
    evidence: "მტკიცებულება",
    confirm: "რეკომენდაციის დადასტურება",
    reject: "უარყოფა",
    confirmRefund: (amount: string) => `TBC-ში ${amount} დაუბრუნდება მომხმარებელს: ბლოკირება მოიხსნება ან ჩამოჭრილი თანხა დაბრუნდება.`,
    paymentUnavailable: "დადასტურებისთვის გადახდის მონაცემები უნდა ჩაიტვირთოს.",
    confirmNoMoney: "თანხა არ მოძრაობს: დავა დაიხურება ამ რეკომენდაციით.",
    rejectWarning: "რეკომენდაცია უარყოფილი იქნება და თანხა არ მოძრაობს.",
    closed: (n: number) => `დახურული დავები (${n})`,
    chip: { recommended: "დავა ღიაა", confirmed: "დავა დადასტურდა", rejected: "დავა უარყოფილია" } as Record<DisputeDecision["status"], string>,
  },
  seal: {
    open: "ქვითრის ბეჭედი",
  },
  feed: {
    heading: "მოვლენები",
    empty: "მოვლენები ჯერ არ არის.",
  },
  payments: {
    heading: "გადახდები",
    empty: "გადახდები ჯერ არ არის.",
    agentKey: "გასაღები",
  },

  events: {
    operations: { capture: "ჩამოჭრის მოთხოვნა", cancel: "ბლოკირების მოხსნის მოთხოვნა" },
    operationStates: { sending: "იგზავნება", unknown: "შედეგი დასაზუსტებელია", declined: "ბანკმა არ დაადასტურა" } as Record<string, string>,
    new: "ახალი",
    decided: (state: string) => `გადაწყვეტილება: ${state}`,
    declined: "გადახდა უარყოფილია",
    illegal: (from: string, to: string) => `დაუშვებელი ცვლილება უარყოფილია: ${from} → ${to}`,
    orderFailed: "მაღაზიამ შეკვეთა ვერ მიიღო (თანხა დაბლოკილი რჩება)",
    flagged: "მაღაზია საეჭვოდ მოინიშნა",
    approvalYes: "მომხმარებელმა დაადასტურა",
    approvalNo: "მომხმარებელმა უარი თქვა",
    hold: {
      capture: { sending: "ჩამოჭრის მოთხოვნა გაიგზავნა", declined: "ჩამოჭრაზე უარი მივიღეთ", unknown: "ჩამოჭრა დაუდასტურებელია" },
      cancel: { sending: "ბლოკირების მოხსნის მოთხოვნა გაიგზავნა", declined: "ბლოკირების მოხსნაზე უარი მივიღეთ", unknown: "ბლოკირების მოხსნა დაუდასტურებელია" },
      refund: { sending: "თანხის დაბრუნების მოთხოვნა გაიგზავნა", declined: "თანხის დაბრუნებაზე უარი მივიღეთ", unknown: "თანხის დაბრუნება დაუდასტურებელია" },
    },
    disputeRecommended: (outcome: string) => `დავა · რეკომენდაცია: ${outcome}`,
    disputeConfirmed: (outcome: string) => `ანალიტიკოსმა დაადასტურა: ${outcome}`,
    disputeRejected: "ანალიტიკოსმა რეკომენდაცია უარყო",
    sealWritten: (from: number, to: number) => `ქვითრები №${from}–№${to} დაილუქა Solana-ზე`,
    kind: {
      "rule.created": "წესი შეიქმნა",
      "key.issued": "აგენტის გასაღები გაიცა",
      "key.revoked": "აგენტის გასაღები გაუქმდა",
      "card.removed": "ბარათი წაიშალა",
      "task.set": "დავალების ლიმიტი დაყენდა",
      "filter.flagged": "მაღაზია საეჭვოდ მოინიშნა",
      "shop.unflagged": "მაღაზიას მონიშვნა მოეხსნა",
      "payment.decided": "გადახდის გადაწყვეტილება",
      "payment.state": "გადახდის მდგომარეობა",
      "approval.requested": "მომხმარებელს დადასტურება ეთხოვა",
      "approval.answered": "მომხმარებელმა უპასუხა",
      "dispute.recommended": "დავაზე რეკომენდაცია მომზადდა",
      "dispute.confirmed": "ანალიტიკოსმა დავა დაადასტურა",
      "seal.written": "ქვითრები Solana-ზე დაილუქა",
      "session.started": "მომხმარებელი შევიდა",
      "session.ended": "მომხმარებელი გავიდა",
      "passkey.added": "წვდომის გასაღები დაემატა",
    } satisfies Record<AuditEvent["kind"], string>,
  },
};

export const demoText = {
 referenceRequired:'მიუთითეთ ზუსტად ამ გადახდის ბანკის ჩანაწერი. მტკიცებულების გარეშე შედეგი უცნობი რჩება და ბიუჯეტი არ თავისუფლდება.',
 findReference:'სატესტო ბანკის შესაბამისი ჩანაწერის მოძიება',
 simulator:'დემო რეჟიმი', noMoney:'რეალური თანხა არ ჩამოიჭრება.',
 // Every demo sign-in is cus_demo, so on the hosted demo all visitors share one rule, budget and history.
 sharedProfile:'საერთო დემო პროფილი', sharedNote:'პროფილი ყველა სტუმრისთვის ერთია, ამიტომ ბიუჯეტში წინა სტუმრების შესყიდვებიც ჩანს.',
 fixture:'აგენტი წინასწარ მომზადებულ სატესტო სცენარს მიჰყვება.',live:'აგენტი პასუხს შენი მოთხოვნის მიხედვით ამზადებს.',
 confirmation:'წესს სატესტო ღილაკით ადასტურებ. ეს ბანკში გადახდის დადასტურება არ არის.',passkey:'წესს წვდომის გასაღებით ადასტურებ.',
 controls:'დემოს პარამეტრები',controlsNote:'სცენარი მხოლოდ შემდეგ გადახდაზე მოქმედებს. შენი ხარჯვის წესი უცვლელი რჩება.',choose:'აირჩიე შემდეგი გადახდის სცენარი.',saving:'ინახება…',failed:'სცენარი ვერ შეიცვალა. სცადე ხელახლა.',
 outcomes:{ok:'ჩვეულებრივი გადახდა',drop:'პირველი პასუხი იკარგება',drop_no_callback:'ორივე პასუხი იკარგება'},
 selected:{ok:'შემდეგი ნებადართული გადახდის პასუხი ჩვეულებრივ დაბრუნდება.',drop:'შემდეგი გადახდის პირველი პასუხი დაიკარგება, შემდეგ კი ბანკის შეტყობინება შედეგს დააზუსტებს.',drop_no_callback:'შემდეგი გადახდის ორივე პასუხი დაიკარგება და თანხა დაზუსტებამდე დარეზერვებული დარჩება.'},
 deliver:'მიწოდების სიმულაცია და ჩამოჭრა',signatureOk:'ხელმოწერა და ქვითრის კავშირი გადამოწმებულია ბრაუზერში და ბანკში.',signatureBad:'ქვითრის გადამოწმება ვერ დასრულდა.',
};

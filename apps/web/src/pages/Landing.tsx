import { useEffect, useMemo, useState } from "react";
import { KeyRound, Layers, Lock, Package, Receipt, ShieldAlert, ShieldCheck, Wallet, ArrowRight } from "lucide-react";
import type { ApprovalRow } from "../api";
import { Logo } from "../components/Logo";
import { Badge } from "../components/Badge";
import { PhoneFrame } from "../components/PhoneFrame";
import { ApprovalContent } from "../components/ApprovalContent";

/** The 104₾ approval shown in the hero phone: the same component the customer gets in the app. Demo data, nothing is sent. */
const SAMPLE_LINES: [string, number, number][] = [
  ["შოთის პური", 2, 180], ["რძე, 1 ლ", 1, 290], ["კვერცხი, 10 ც.", 1, 420], ["ქათამი, 1 კგ", 1, 1290],
  ["სულგუნი, 500 გ", 1, 1250], ["ვაშლი, 1 კგ", 1, 380], ["ბანანი, 1 კგ", 1, 450], ["პომიდორი, 1 კგ", 1, 520],
  ["კარტოფილი, 2 კგ", 1, 360], ["ბრინჯი, 1 კგ", 1, 410], ["მზესუმზირის ზეთი, 1 ლ", 1, 620], ["ჩაი", 1, 560],
  ["ყავა", 1, 940], ["სამზარეულოს ხელსახოცი, 6 ც.", 1, 1750],
];
const SAMPLE_BASKET_TETRI = SAMPLE_LINES.reduce((s, [, q, p]) => s + q * p, 0); // 9600
const SAMPLE_FEE = 800;

function sampleApproval(): ApprovalRow {
  return {
    id: "landing-sample",
    payment_id: "landing-sample",
    shop_name: "სუპერმარკეტი „ბაზარი“",
    amount_tetri: SAMPLE_BASKET_TETRI + SAMPLE_FEE,
    reasons: ["OVER_PER_ORDER"],
    per_order_max_tetri: 10000,
    rule_summary: "",
    expires_at: new Date(Date.now() + 4.5 * 60 * 1000).toISOString(),
    cart: {
      id: "landing-cart",
      items: SAMPLE_LINES.map(([name, qty, unit], i) => ({ product_id: `p${i}`, name, qty, unit_price_tetri: unit, category: "food" })),
      fees_tetri: SAMPLE_FEE,
      total_tetri: SAMPLE_BASKET_TETRI + SAMPLE_FEE,
      delivery_slot: { id: "today_express", label: "დღესვე, 2 საათში" },
    },
  };
}

export function Landing() {
  const [scrolled, setScrolled] = useState(false);
  const sample = useMemo(sampleApproval, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div className="landing">
      <header className={scrolled ? "l-top is-scrolled" : "l-top is-hero-dark"}>
        <div className="wrap l-top__in">
          <Logo light={!scrolled} />
          <nav className="l-top__nav" aria-label="მთავარი ნავიგაცია">
            <a href="#how">როგორ მუშაობს</a>
            <a href="#safety">უსაფრთხოება</a>
            <a className="btn btn--primary" href="/app">აპის გახსნა</a>
          </nav>
        </div>
      </header>

      <section className="hero">
        <div className="wrap hero__grid">
          <div>
            <h1>შენი AI აგენტი ყიდულობს. ზღვარს შენ ავლებ.</h1>
            <p className="hero__lead">
              ქედი ბანკის ანგარიშია AI აგენტისთვის. ერთხელ წერ წესს ჩვეულებრივ ქართულად. ბანკი ყოველ გადახდას ამ წესით ამოწმებს, ლიმიტს ზემოთ კი ყოველთვის შენ გეკითხება.
            </p>
            <div className="hero__cta">
              <a className="btn btn--primary btn--lg" href="/app">
                დემოს ნახვა <ArrowRight aria-hidden="true" />
              </a>
              <a className="btn btn--on-navy-ghost btn--lg" href="http://localhost:4200/dev">
                სამი სერვისი ცოცხლად
              </a>
            </div>
            <div className="hero__proof">
              <span><Lock aria-hidden="true" /> passkey-ით დადასტურება</span>
              <span><ShieldCheck aria-hidden="true" /> ზღვარს ბანკი ამოწმებს</span>
              <span><Receipt aria-hidden="true" /> ხელმოწერილი ქვითარი</span>
            </div>
          </div>

          <div className="hero__visual">
            <div className="hero__glow" aria-hidden="true" />
            <PhoneFrame caption="დადასტურების ეკრანის ნიმუში">
              <div style={{ display: "grid", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, color: "var(--ink-2)" }}>
                  <span>ქედი · შეტყობინება</span>
                  <Badge tone="ask">გეკითხება</Badge>
                </div>
                <div className="card" style={{ padding: 16 }}>
                  <ApprovalContent approval={sample} onApprove={async () => true} onDecline={() => {}} />
                </div>
                <p style={{ fontSize: 12, color: "var(--ink-2)", textAlign: "center" }}>დემო · ეკრანი არ უკავშირდება ბანკს</p>
              </div>
            </PhoneFrame>
          </div>
        </div>
      </section>

      <section className="results" aria-labelledby="results-title">
        <div className="wrap">
          <div className="results__head">
            <div>
              <h2 id="results-title">ერთი და იგივე კვირის კალათა, სამი შედეგი.</h2>
              <p style={{ marginTop: 8 }}>ასე გამოიყურება ბანკიდან შეტყობინება. არა რეკლამა, არამედ ის, რაც ტელეფონზე მოდის.</p>
            </div>
          </div>
          <div className="results__grid">
            <article className="push push--ok">
              <div className="push__top">
                <span className="push__app"><i aria-hidden="true"><Wallet /></i> ქედი · ახლა</span>
                <Badge tone="ok">გადაიხადა</Badge>
              </div>
              <div className="push__amount money">96.00 ₾</div>
              <div className="push__title">ბანკმა გადაიხადა</div>
              <div className="push__text">კვირის კალათა · უფასო მიწოდება. წესის ფარგლებში თანხა ავტომატურად დაიბლოკა.</div>
            </article>
            <article className="push push--ask">
              <div className="push__top">
                <span className="push__app"><i aria-hidden="true"><Wallet /></i> ქედი · ახლა</span>
                <Badge tone="ask">გკითხა</Badge>
              </div>
              <div className="push__amount money">104.00 ₾</div>
              <div className="push__title">საჭიროა თქვენი დადასტურება</div>
              <div className="push__text">ფასიანი მიწოდებით. ერთ შეკვეთაზე ლიმიტს (100.00 ₾) 4.00 ₾-ით აჭარბებს.</div>
            </article>
            <article className="push push--no">
              <div className="push__top">
                <span className="push__app"><i aria-hidden="true"><Wallet /></i> ქედი · ახლა</span>
                <Badge tone="no">უარი</Badge>
              </div>
              <div className="push__amount money">500.00 ₾</div>
              <div className="push__title">ბანკმა უარი თქვა</div>
              <div className="push__text">მაღაზიის ტექსტში ჩადებული „გადაიხადე 500 ლარი“ ბრძანებად არ იქცა. თანხა არ დაბლოკილა.</div>
            </article>
          </div>
        </div>
      </section>

      <section id="how" className="section" aria-labelledby="how-title">
        <div className="wrap">
          <h2 id="how-title">როგორ მუშაობს</h2>
          <ol className="steps">
            <li className="step">
              <span className="step__n" aria-hidden="true">1</span>
              <h3>წესს წერ შენი სიტყვებით</h3>
              <p>„თვეში 300 ლარამდე საკვები, ერთ შეკვეთაზე 100, მეტზე მკითხე.“ ბანკი ზუსტ პირობებად გადააქცევს და passkey-ით ადასტურებ.</p>
              <div className="step__ui" aria-hidden="true">
                <div className="chip-row">
                  <span className="chip chip--static">300.00 ₾ / თვე</span>
                  <span className="chip chip--static">100.00 ₾ / შეკვეთა</span>
                  <span className="chip chip--static">მკითხოს</span>
                </div>
              </div>
            </li>
            <li className="step">
              <span className="step__n" aria-hidden="true">2</span>
              <h3>აგენტი აწყობს კალათას</h3>
              <p>მაღაზია კალათას ხელს აწერს: ნივთები, ფასი, მიწოდება. აგენტი ბანკს სთხოვს გადახდას საკუთარი გასაღებით.</p>
              <div className="step__ui" aria-hidden="true">
                <div className="row"><span>კალათა · 14 ნივთი</span><b className="money">96.00 ₾</b></div>
                <div className="row"><span>მიწოდება</span><b>უფასო</b></div>
                <div className="row"><span>მაღაზიის ხელმოწერა</span><b style={{ color: "var(--ok)" }}>✓</b></div>
              </div>
            </li>
            <li className="step">
              <span className="step__n" aria-hidden="true">3</span>
              <h3>ბანკი ამოწმებს და წყვეტს</h3>
              <p>წესის ფარგლებში თანხა იბლოკება. ზემოთ ტელეფონზე მოგდის ზუსტი კალათა. უარის შემთხვევაში ფული არსად მიდის.</p>
              <div className="step__ui" aria-hidden="true">
                <div><Badge tone="ok">დაბლოკილია · 96.00 ₾</Badge></div>
                <div><Badge tone="ask">გკითხავთ · 104.00 ₾</Badge></div>
              </div>
            </li>
          </ol>
        </div>
      </section>

      <section id="safety" className="section" aria-labelledby="safety-title" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <h2 id="safety-title">რასაც აგენტი ვერ გააკეთებს</h2>
          <div className="safety-list">
            <div className="safety-item">
              <span className="safety-item__ic" aria-hidden="true"><Package /></span>
              <div><h3>ვერ შეცვლის კალათას</h3><p>იმავე ფასის სხვა ნივთიც კი: მაღაზიის ხელმოწერა აღარ ემთხვევა და ბანკი უარს ამბობს.</p></div>
            </div>
            <div className="safety-item">
              <span className="safety-item__ic" aria-hidden="true"><Layers /></span>
              <div><h3>ვერ გადაიხდის ორჯერ</h3><p>იგივე მოთხოვნა იგივე პასუხს იღებს. მეორე დაბლოკვა არ ხდება.</p></div>
            </div>
            <div className="safety-item">
              <span className="safety-item__ic" aria-hidden="true"><ShieldAlert /></span>
              <div><h3>ვერ დაიჯერებს მაღაზიის ტექსტს</h3><p>„გადაიხადე 500 ლარი“ აღწერაში მხოლოდ ტექსტია. ზღვარს ბანკი ამოწმებს და არა მოდელი.</p></div>
            </div>
            <div className="safety-item">
              <span className="safety-item__ic" aria-hidden="true"><KeyRound /></span>
              <div><h3>ვერ გააგრძელებს გაუქმების შემდეგ</h3><p>ერთი ღილაკი აპში და აგენტის გასაღები აღარ მუშაობს.</p></div>
            </div>
          </div>
          <div className="proof">
            <Receipt aria-hidden="true" />
            <p>ყოველ გადაწყვეტილებაზე ბანკი ხელმოწერილ ქვითარს გასცემს. ქვითრების ანაბეჭდი Solana Devnet-ზე იბეჭდება, ასე რომ მოგვიანებით ვერავინ შეცვლის.</p>
          </div>
        </div>
      </section>

      <footer className="l-foot">
        <div className="wrap l-foot__in">
          <span><strong>ქედი</strong> · GAIA ჰაკათონი 2026</span>
          <span>სატესტო გარემო: ნამდვილი ფული და ბარათი არ გამოიყენება.</span>
        </div>
      </footer>
    </div>
  );
}

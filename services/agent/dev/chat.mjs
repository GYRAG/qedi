// Dev helper: sends one chat message to the demo agent and prints the stream.
// Usage:  node dev/chat.mjs            (the demo weekly basket)
//         node dev/chat.mjs "შენი ტექსტი"
//         node dev/chat.mjs --reset    (start a new conversation first)
const AGENT = "http://localhost:4200";
const DEFAULT = "კვირის საყიდლები მიყიდე: 2 რძე, 2 შოთი, კვერცხი, იმერული ყველი, ქათმის ფილე, კარტოფილი, პომიდორი, კიტრი, მაკარონი, ბრინჯი, ზეთი, 2 მაწონი, ბანანი, ვაშლი";

const args = process.argv.slice(2);
if (args[0] === "--reset") {
  await fetch(`${AGENT}/chat/reset`, { method: "POST" });
  console.log("(ახალი საუბარი)");
  args.shift();
}
const message = args.join(" ") || DEFAULT;

const res = await fetch(`${AGENT}/chat`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ message }),
});
if (!res.ok) {
  console.error(res.status, await res.text());
  process.exit(1);
}

const icons = { step: "→", decision: "🏦", done: "✅", error: "⚠️" };
const decoder = new TextDecoder();
let buf = "";
for await (const chunk of res.body) {
  buf += decoder.decode(chunk, { stream: true });
  let i;
  while ((i = buf.indexOf("\n\n")) >= 0) {
    const line = buf.slice(0, i).replace(/^data: /, "");
    buf = buf.slice(i + 2);
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    console.log(`${icons[e.type] ?? "·"} ${e.text}`);
    if (e.type === "decision" || e.type === "error") console.log("   ", JSON.stringify(e.data));
  }
}

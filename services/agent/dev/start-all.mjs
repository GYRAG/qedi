// DEV: starts the shop, the MOCK bank and the agent in one terminal, then prints the viewer link.
// Usage (from services/agent):  npm run demo
// Set GEMINI_API_KEY or ANTHROPIC_API_KEY in this terminal first.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const agentDir = join(here, "..");
const shopDir = join(agentDir, "..", "shops");

const procs = [
  { name: "მაღაზია", color: 33, cwd: shopDir, cmd: "npx tsx src/server.ts" },
  { name: "ბანკი  ", color: 36, cwd: agentDir, cmd: "npx tsx dev/mock-bank.ts" },
  { name: "აგენტი ", color: 35, cwd: agentDir, cmd: "npx tsx src/server.ts" },
];

const children = procs.map(({ name, color, cwd, cmd }) => {
  const child = spawn(cmd, { cwd, shell: true, env: process.env });
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  const out = (buf) => buf.toString().split(/\r?\n/).filter(Boolean).forEach((l) => console.log(prefix + l));
  child.stdout.on("data", out);
  child.stderr.on("data", out);
  child.on("exit", (code) => console.log(`${prefix}გაჩერდა (${code})`));
  return child;
});

if (!process.env.GEMINI_API_KEY && !process.env.ANTHROPIC_API_KEY) {
  console.log("\x1b[31m⚠️  GEMINI_API_KEY ან ANTHROPIC_API_KEY არ არის დაყენებული: აგენტი მოდელს ვერ გამოიძახებს.\x1b[0m");
}
setTimeout(() => console.log("\n👉 გახსენი: http://localhost:4200/dev   (გასაჩერებლად: Ctrl + C)\n"), 4000);

const stop = () => { for (const c of children) c.kill(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

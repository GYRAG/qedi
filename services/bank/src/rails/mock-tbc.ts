// MOCK: TBC Checkout API stub. Real: TBC Checkout /v1/tpay/* (TBC_MODE=sandbox).
import Fastify from "fastify";
import { PORTS } from "@qedi/shared";

const app = Fastify();
app.get("/health", async () => ({ ok: true, service: "mock-tbc" }));
await app.listen({ host: "127.0.0.1", port: PORTS.tbc_mock });

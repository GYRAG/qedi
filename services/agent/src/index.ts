import Fastify from "fastify";
import { PORTS } from "@qedi/shared";

const app = Fastify();
app.get("/health", async () => ({ ok: true, service: "agent" }));
await app.listen({ host: "127.0.0.1", port: PORTS.agent });

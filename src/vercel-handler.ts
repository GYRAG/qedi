// Vercel function entry (Node launcher): a classic (req, res) handler built from the Hono app.
import { getRequestListener } from "@hono/node-server";
import { app } from "./app.js";

export default getRequestListener(app.fetch);

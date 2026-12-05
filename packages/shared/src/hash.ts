import { createHash } from "node:crypto";
import { canonical } from "./canonical";

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hashOf(value: unknown): string {
  return sha256Hex(canonical(value));
}

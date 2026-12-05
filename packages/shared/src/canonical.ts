export function canonical(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Cannot canonicalize non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + Array.from(value, canonical).join(",") + "]";
  }
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== null && prototype !== Object.prototype) {
      throw new Error("Cannot canonicalize " + (prototype.constructor?.name ?? "object"));
    }
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record)
      .filter(key => record[key] !== undefined)
      .sort()
      .map(key => JSON.stringify(key) + ":" + canonical(record[key]));
    return "{" + fields.join(",") + "}";
  }
  throw new Error("Cannot canonicalize " + typeof value);
}

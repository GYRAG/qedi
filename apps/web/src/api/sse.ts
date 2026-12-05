// Server-sent events read from a fetch stream (POST /agent/chat can't use EventSource, which only does GET).

/**
 * Splits complete events off the front of `buffer`. Each event's `data:` lines are joined and
 * parsed as JSON; an event that isn't JSON is skipped. Returns what's left for the next chunk.
 */
export function takeEvents(buffer: string): { events: unknown[]; rest: string } {
  const blocks = buffer.replace(/\r\n?/g, "\n").split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: unknown[] = [];
  for (const block of blocks) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    try {
      events.push(JSON.parse(data));
    } catch {
      // not ours: skip it rather than end the stream
    }
  }
  return { events, rest };
}

/** Reads a server-sent events body to the end, handing each event over as it arrives. */
export async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (event: unknown) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const { events, rest } = takeEvents(buffer + decoder.decode(value, { stream: true }));
    buffer = rest;
    events.forEach(onEvent);
  }
  takeEvents(buffer + decoder.decode() + "\n\n").events.forEach(onEvent);
}

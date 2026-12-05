import type { Command, Evidence, Rail, Store } from "./payment-engine.mts";

// MOCK: local provider journal. Real: submit to a confirmed sandbox, verify
// status via provider details. This operation-id lookup is simulator-specific.
export class MockRail implements Rail {
  private db: Store;
  next: "ok" | "decline" | "drop" = "ok";
  calls = 0;
  constructor(db: Store) {
    this.db = db;
    db.exec("CREATE TABLE IF NOT EXISTS mock_executions (id TEXT PRIMARY KEY, evidence TEXT NOT NULL)");
  }
  async execute(command: Readonly<Command>): Promise<Evidence> {
    this.calls++;
    const mode = this.next;
    this.next = "ok";
    const evidence: Evidence = { ...command, outcome: mode === "decline" ? "declined" : "accepted" };
    this.db.prepare("INSERT INTO mock_executions(id,evidence) VALUES(?,?)")
      .run(command.operationId, JSON.stringify(evidence));
    if (mode === "drop") throw new Error("MOCK_RESPONSE_LOST");
    return evidence;
  }
  async lookup(command: Readonly<Command>): Promise<Evidence | undefined> {
    const row = this.db.prepare("SELECT evidence FROM mock_executions WHERE id=?").get(command.operationId);
    return row ? JSON.parse(String(row.evidence)) : undefined;
  }
}

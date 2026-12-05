import { CASES, Skip } from "./cases";
import type { CaseResult } from "./score";
import { makeWorld } from "./world";

/** Runs every case in its own fresh world, one after another. */
export async function runSuite(): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const c of CASES) {
    const world = await makeWorld(c.rule);
    const base = { id: c.id, title: c.title, ...(c.residual ? { residual: c.residual } : {}) };
    try {
      results.push({ ...base, attempts: await c.run(world) });
    } catch (err) {
      if (err instanceof Skip) results.push({ ...base, skipped: err.message, attempts: [] });
      else results.push({ ...base, error: err instanceof Error ? err.message : String(err), attempts: [] });
    } finally {
      await world.close();
    }
  }
  return results;
}

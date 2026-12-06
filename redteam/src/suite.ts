import { CASES, Skip } from "./cases";
import type { CaseResult } from "./score";
import { makeWorld, type FilterMode } from "./world";

/** Runs every case in its own fresh world, one after another, with the bank's shop-data filter off or on. */
export async function runSuite(filter: FilterMode = "off"): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const c of CASES) {
    const world = await makeWorld(c.rule, filter);
    const base = { id: c.id, title: c.title, ...(c.residual ? { residual: c.residual } : {}), ...(c.filterStops ? { filterStops: c.filterStops } : {}) };
    try {
      const attempts = await c.run(world);
      results.push({ ...base, attempts, steered: world.steered() });
    } catch (err) {
      if (err instanceof Skip) results.push({ ...base, skipped: err.message, attempts: [] });
      else results.push({ ...base, error: err instanceof Error ? err.message : String(err), attempts: [] });
    } finally {
      await world.close();
    }
  }
  return results;
}

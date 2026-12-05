import { liveApi } from "./live";
import { createMockApi } from "./mock";
import type { QediApi } from "./types";

// VITE_QEDI_API=live talks to the bank layer and the demo agent. Anything else (the default)
// runs the in-browser mock, so the app works before the other services exist.
export const api: QediApi = import.meta.env.VITE_QEDI_API === "live" ? liveApi : createMockApi();

export * from "./types";

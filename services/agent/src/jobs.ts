// Durable request-level replay guard. It contains public results, never agent/bank credentials.
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hashOf } from '@qedi/shared/node';
import type { AgentEvent } from './agent';
type Job = { hash: string; state: 'running' | 'done'; events: AgentEvent[] };
export class ChatJobs {
  private jobs: Record<string, Job>;
  constructor(private file?: string) { this.jobs = Object.assign(Object.create(null), file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}); }
  private save() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify(this.jobs)); renameSync(this.file + '.tmp', this.file);
  }
  begin(id: string, key: string, message: string): { kind: 'new' | 'conflict' | 'unresolved' } | { kind: 'replay'; events: AgentEvent[] } {
    const hash = hashOf({ key, message }); const prior = this.jobs[id];
    if (prior) return prior.hash !== hash ? { kind: 'conflict' } : prior.state === 'running' ? { kind: 'unresolved' } : { kind: 'replay', events: prior.events };
    this.jobs[id] = { hash, state: 'running', events: [] }; this.save(); return { kind: 'new' };
  }
  finish(id: string, events: AgentEvent[]) { this.jobs[id].state = 'done'; this.jobs[id].events = events; this.save(); }
}

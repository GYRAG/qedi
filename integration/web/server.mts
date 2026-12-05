import Fastify from 'fastify';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runLiveTask } from '../live/session.mts';
import type { LiveTaskResult, LiveTaskOptions } from '../live/session.mts';
import { mockModel, reactiveShopper, MOCK_MODEL_ID } from '../live/mock-model.mts';
import { createLiveClaude } from '../../services/agent/src/adapters.mts';
import { hashOf } from '../../services/bank/src/rails/fixtures/fixture-shared.mts';

export const DEMO_REQUEST = 'ბრინჯი 5 კგ, ზეითუნის ზეთი 1 ლ და ორი 500 გ ყავა მიყიდე, მიწოდებიანად 100 ლარამდე';
type Input = { request_id: string; message: string; alternative: boolean };
type Task = { request_id: string; fingerprint: string; status: 'running' | 'completed' | 'unknown'; result?: LiveTaskResult };
type Options = { mode: 'fixture' | 'live'; directory: string; execute?: (input: Input) => Promise<LiveTaskResult> };

export async function buildServer(options: Options) {
  if (process.env.TBC_MODE && process.env.TBC_MODE !== 'mock') throw new Error('SIMULATOR_ONLY');
  const claude = options.mode === 'live' && !options.execute
    ? await createLiveClaude(process.env.ANTHROPIC_API_KEY || '') : undefined;
  if (options.mode === 'live' && !options.execute && !process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY_REQUIRED');
  if (claude) await claude.preflight();
  mkdirSync(options.directory, { recursive: true });
  const current = new Map<string, Task>();
  const active = new Set<Promise<void>>();
  const file = (id: string) => join(options.directory, id + '.json');
  const save = (t: Task) => { writeFileSync(file(t.request_id) + '.tmp', JSON.stringify(t)); renameSync(file(t.request_id) + '.tmp', file(t.request_id)); };
  function load(id: string): Task | undefined {
    if (current.has(id)) return current.get(id);
    if (!existsSync(file(id))) return undefined;
    const t: Task = JSON.parse(readFileSync(file(id), 'utf8'));
    // Crash after acceptance is uncertain. Never execute this id again after restart.
    if (t.status === 'running') { t.status = 'unknown'; save(t); }
    current.set(id, t); return t;
  }
  const app = Fastify({ logger: false, bodyLimit: 8192 });
  app.addHook('onRequest', async (request, reply) => {
    const host = request.headers.host || '';
    if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host)) return reply.code(403).send({ error: { code: 'LOCAL_ONLY' } });
    if (request.headers.origin && !['http://localhost:5173', 'http://127.0.0.1:5173', `http://${host}`].includes(request.headers.origin))
      return reply.code(403).send({ error: { code: 'ORIGIN_DENIED' } });
    reply.header('Cache-Control', 'no-store');
  });
  app.get('/config', async () => ({ mode: options.mode, provider: 'simulator', bank_per_order_limit_tetri: 10000, demo_request: DEMO_REQUEST }));
  const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
  app.post<{ Body: Input }>('/chat', async (request, reply) => {
    const input = request.body;
    if (!input || !validId(input.request_id) || typeof input.message !== 'string' || !input.message.trim() || input.message.length > 1000 || typeof input.alternative !== 'boolean')
      return reply.code(400).send({ error: { code: 'INVALID_TASK' } });
    // MOCK model knows only this explicit basket; never silently buy it for another request.
    if (options.mode === 'fixture' && input.message.trim() !== DEMO_REQUEST)
      return reply.code(400).send({ error: { code: 'FIXTURE_REQUEST_ONLY' } });
    const fingerprint = hashOf({ message: input.message, alternative: input.alternative, mode: options.mode });
    const previous = load(input.request_id);
    if (previous) return previous.fingerprint === fingerprint ? previous : reply.code(409).send({ error: { code: 'IDEMPOTENCY_CONFLICT' } });
    const task: Task = { request_id: input.request_id, fingerprint, status: 'running' };
    save(task); current.set(task.request_id, task); // durable acceptance before calling any model/bank
    const run = async () => {
      try {
        const model = claude?.model ?? mockModel(reactiveShopper()).model;
        const settings: LiveTaskOptions = { message: input.message, alternative: input.alternative, model,
          model_label: { live: options.mode === 'live', requested: claude?.requested ?? MOCK_MODEL_ID },
          describeModelError: claude?.describeError };
        task.result = await (options.execute ? options.execute(input) : runLiveTask(settings));
        task.status = 'completed'; save(task);
      } catch { task.status = 'unknown'; save(task); } // no automatic retry after an uncertain failure
    };
    const pending = run().finally(() => active.delete(pending)); active.add(pending);
    return reply.code(202).send(task);
  });
  app.get<{ Params: { id: string } }>('/tasks/:id', async (request, reply) => {
    if (!validId(request.params.id)) return reply.code(400).send({ error: { code: 'INVALID_TASK' } });
    return load(request.params.id) ?? reply.code(404).send({ error: { code: 'TASK_NOT_FOUND' } });
  });
  app.addHook('onClose', async () => { await Promise.allSettled(active); });
  return app;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const mode = process.argv.includes('--live') ? 'live' : 'fixture';
  const app = await buildServer({ mode, directory: resolve('integration/web/.tasks') });
  await app.listen({ port: 4200, host: '127.0.0.1' });
  console.log(`Qedi agent :4200 | model: ${mode} | LOCAL payment simulator | no real money`);
}

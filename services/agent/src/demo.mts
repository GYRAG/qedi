import { ShoppingAgent } from './agent.mts';
import { fixture, fixtureModel } from './fixture.mts';
import { createClaudeModel } from './adapters.mts';

const liveModel = process.argv.includes('--claude');
const outcome = process.argv.find(a => a.startsWith('--state='))?.slice(8) ?? 'held';
if (!['held', 'captured', 'unknown', 'pending_approval', 'declined'].includes(outcome)) throw new Error('INVALID_FIXTURE_STATE');
if (process.env.TBC_MODE && process.env.TBC_MODE !== 'mock') throw new Error('SIMULATOR_ONLY');
console.log(`LOCAL SIMULATOR | bank/merchant/provider/signatures: FIXTURE | Claude: ${liveModel ? 'LIVE API (credits)' : 'SCRIPTED FIXTURE'}`);
const f = fixture(outcome);
const agent = new ShoppingAgent(f.bank, liveModel ? await createClaudeModel() : fixtureModel(), f.host);
const result = await agent.run('ორი ლიტრი რძე მიყიდე, მიწოდებიანად 15 ლარამდე');
console.log(result.text);
console.log('Bank tool calls:', result.trace.join(' → '));
console.log('Simulated provider holds:', f.providerCalls());
if (result.state === 'not_started') process.exitCode = 1;

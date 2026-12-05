// Reuse the existing acceptance suite, with free ports so the team's running demo is untouched.
import { isolatePorts } from './ports.mts';
await isolatePorts();
await import('../../services/agent/e2e/acceptance.test.ts');

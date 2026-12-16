/** Runs the full reference-data pipeline in order. User records are never touched. */
import { execFileSync } from 'node:child_process';
const steps = ['build-registry', 'build-geometry', 'build-stats', 'build-airports', 'build-attractions', 'build-visas', 'build-cities', 'build-provinces', 'bundle'];
for (const step of steps) {
  console.log(`\n=== ${step} ===`);
  execFileSync(process.execPath, ['--import', 'tsx', `scripts/data/${step}.ts`], { stdio: 'inherit' });
}

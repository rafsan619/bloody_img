// Starts the screen with the pretend engine. ?phone=1 gives phone limits, and
// ?max=3 changes how many files fit in one go.
import { startApp } from '../../src/ui/app.ts';
import { FakeEngine } from '../../src/ui/fake-engine.ts';
import { collectFiles } from '../../src/ui/intake.ts';

const query = new URLSearchParams(location.search);
const engine = new FakeEngine({
  phone: query.get('phone') === '1',
  ...(query.has('max') ? { maxFiles: Number(query.get('max')) } : {}),
});

declare global {
  interface Window { bloodpix: { engine: FakeEngine; collectFiles: typeof collectFiles } }
}
window.bloodpix = { engine, collectFiles };
startApp(document.getElementById('app')!, engine);

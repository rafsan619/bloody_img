// Starts the real page.
import moduleUrl from '../build/release.wasm?url';
import PictureWorker from './engine/worker.ts?worker&inline';
import { startApp } from './ui/app.ts';
import { createEngine } from './ui/engine.ts';

async function load(url: string): Promise<WebAssembly.Module> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  // Not compileStreaming: it refuses hosts that send the wrong type for .wasm files.
  return WebAssembly.compile(await response.arrayBuffer());
}

// A finger as the main pointer means a phone or a tablet.
const phone = matchMedia('(pointer: coarse)').matches;
startApp(document.getElementById('app')!, createEngine(load(moduleUrl), () => new PictureWorker(), phone));

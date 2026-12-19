/**
 * Child process of WorkerEmbedder: loads the ONNX model once and embeds batches on request.
 * The first run downloads the model (~130 MB) into the cache folder; later runs are offline.
 *
 * One request at a time, queries first: a search waits at most for the passage batch already
 * running, never for the backlog of a reindex (RNF-02).
 */
import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { nextRequest } from './embed-queue.ts';

interface Request {
  id: number;
  texts: string[];
  kind: 'query' | 'passage';
  model: string;
  cacheDir: string;
}

let extractor: Promise<FeatureExtractionPipeline> | undefined;

function load(model: string, cacheDir: string) {
  env.cacheDir = cacheDir;
  extractor ??= pipeline('feature-extraction', model, { dtype: 'q8' });
  return extractor;
}

const queue: Request[] = [];
let busy = false;

async function drain() {
  if (busy) return;
  busy = true;
  try {
    for (let m = nextRequest(queue); m; m = nextRequest(queue)) {
      try {
        const ex = await load(m.model, m.cacheDir);
        // E5 models expect these prefixes.
        const texts = /e5/i.test(m.model) ? m.texts.map((t) => `${m.kind}: ${t}`) : m.texts;
        const out = await ex(texts, { pooling: 'mean', normalize: true });
        const dim = out.dims.at(-1) as number;
        process.send?.({ id: m.id, data: new Float32Array(out.data as Float32Array), dim });
      } catch (e) {
        process.send?.({ id: m.id, error: (e as Error).message });
      }
    }
  } finally {
    busy = false;
  }
}

process.on('message', (m: Request) => {
  queue.push(m);
  void drain();
});

process.on('disconnect', () => process.exit(0));

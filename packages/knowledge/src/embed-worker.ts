/**
 * Child process of WorkerEmbedder: loads the ONNX model once and embeds batches on request.
 * The first run downloads the model (~130 MB) into the cache folder; later runs are offline.
 */
import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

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

process.on('message', (m: Request) => {
  void (async () => {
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
  })();
});

process.on('disconnect', () => process.exit(0));

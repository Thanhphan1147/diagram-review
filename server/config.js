import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(here, '..');

export const config = {
  port: Number(process.env.PORT || 3090),
  host: process.env.HOST || '0.0.0.0',
  samplesDir: path.resolve(process.env.SAMPLES_DIR || path.join(ROOT, 'samples')),
  dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
  publicDir: path.join(ROOT, 'dist'),
};

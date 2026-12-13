import path from 'node:path';
import express from 'express';

export const hashedAssetCacheControl = 'public, max-age=31536000, immutable';

export function mountHashedAssets(app, distDir = 'dist') {
  const root = path.resolve(distDir);
  app.use('/assets', express.static(path.join(root, 'assets'), {
    immutable: true,
    maxAge: '1y',
    setHeaders(res) {
      res.setHeader('Cache-Control', hashedAssetCacheControl);
    },
  }));
}

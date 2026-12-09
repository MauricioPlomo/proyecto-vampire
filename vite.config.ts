import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const VIRTUAL_ASSETS_ID = 'virtual:public-assets';
const RESOLVED_VIRTUAL_ASSETS_ID = `\0${VIRTUAL_ASSETS_ID}`;
const IMAGE_EXTENSION_RE = /\.(png|webp|jpe?g|svg|avif|gif)$/i;

function scanPublicAssets(publicAssetsDir: string): string[] {
  if (!fs.existsSync(publicAssetsDir)) {
    return [];
  }

  const results: string[] = [];
  const stack: { dir: string; prefix: string }[] = [{ dir: publicAssetsDir, prefix: 'assets' }];

  while (stack.length > 0) {
    const current = stack.pop()!;
    const entries = fs.readdirSync(current.dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) {
        continue;
      }
      const fullPath = path.join(current.dir, entry.name);
      const relPath = `${current.prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        stack.push({ dir: fullPath, prefix: relPath });
      } else if (entry.isFile() && IMAGE_EXTENSION_RE.test(entry.name)) {
        results.push(relPath);
      }
    }
  }

  results.sort();
  return results;
}

function publicAssetsManifestPlugin(): Plugin {
  let publicAssetsDir = path.resolve(process.cwd(), 'public', 'assets');

  return {
    name: 'public-assets-manifest',
    configResolved(config) {
      publicAssetsDir = path.resolve(config.root, 'public', 'assets');
    },
    resolveId(id) {
      if (id === VIRTUAL_ASSETS_ID) {
        return RESOLVED_VIRTUAL_ASSETS_ID;
      }
      return undefined;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_ASSETS_ID) {
        const files = scanPublicAssets(publicAssetsDir);
        return `export const publicAssets = ${JSON.stringify(files)};`;
      }
      return undefined;
    },
    configureServer(server) {
      const publicDir = path.dirname(publicAssetsDir);
      if (fs.existsSync(publicDir)) {
        server.watcher.add(publicDir);
      }

      const handleAssetChange = (changedPath: string) => {
        const rel = path.relative(publicAssetsDir, changedPath);
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
          const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ASSETS_ID);
          if (mod) {
            server.moduleGraph.invalidateModule(mod);
            server.ws.send({ type: 'full-reload' });
          }
        }
      };

      server.watcher.on('add', handleAssetChange);
      server.watcher.on('unlink', handleAssetChange);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [publicAssetsManifestPlugin()],
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
  },
});

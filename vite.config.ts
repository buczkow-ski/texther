import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const isDemo = mode === 'demo';
  const rootDir = resolve(__dirname, 'src');

  return {
    root: rootDir,
    base: './',
    publicDir: false,
    plugins: [
      {
        name: 'texther-dev-root-redirect',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const url = req.url ?? '/';
            const [pathname, search] = url.split('?');
            if (pathname === '/' || pathname === '/index.html') {
              res.statusCode = 302;
              res.setHeader('Location', `/demo/${search ? `?${search}` : ''}`);
              res.end();
              return;
            }
            next();
          });
        },
      },
    ],
    define: {
      __TEXTHER_DEMO__: JSON.stringify(isDemo || mode === 'development'),
    },
    build: {
      outDir: isDemo ? resolve(__dirname, 'dist/demo') : resolve(__dirname, 'dist/cep'),
      emptyOutDir: isDemo,
      target: ['es2020', 'chrome88'],
      modulePreload: false,
      cssCodeSplit: true,
      assetsInlineLimit: 4096,
      rollupOptions: {
        input: isDemo
          ? {
              demo: resolve(rootDir, 'demo/index.html'),
              panel: resolve(rootDir, 'panel/index.html'),
              searchbar: resolve(rootDir, 'searchbar/index.html'),
              animator: resolve(rootDir, 'animator/index.html'),
            }
          : {
              panel: resolve(rootDir, 'panel/index.html'),
              searchbar: resolve(rootDir, 'searchbar/index.html'),
              animator: resolve(rootDir, 'animator/index.html'),
              background: resolve(rootDir, 'background/index.html'),
            },
      },
    },
    server: {
      port: 5173,
      strictPort: false,
      fs: {
        allow: [resolve(__dirname)],
      },
    },
  };
});

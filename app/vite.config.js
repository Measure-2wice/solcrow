import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode, command, isPreview }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const cluster = env.SOLANA_CLUSTER || 'devnet';
  const isBuild = command === 'build';
  if (!['devnet', 'localnet'].includes(cluster)) {
    throw new Error('SOLANA_CLUSTER must be devnet or localnet');
  }

  if (isBuild && !env.SOLCROW_API_URL) {
    throw new Error('Set SOLCROW_API_URL for production builds');
  }
  const api = new URL(env.SOLCROW_API_URL || 'http://127.0.0.1:3000');
  const rpc = env.SOLANA_RPC_URL ? new URL(env.SOLANA_RPC_URL) : undefined;
  if ((command === 'serve' || isPreview || isBuild) && !rpc) {
    throw new Error('Set SOLANA_RPC_URL before starting or building Solaward');
  }
  if (isBuild && rpc.protocol !== 'https:') {
    throw new Error('SOLANA_RPC_URL must use HTTPS for production builds');
  }

  const proxy = {
    '/api/solcrow': {
      target: api.origin,
      changeOrigin: true,
      rewrite: (path) => api.pathname.replace(/\/$/, '') + path.slice('/api/solcrow'.length),
    },
  };
  if (rpc) {
    proxy['^/api/rpc$'] = {
      target: rpc.origin,
      changeOrigin: true,
      rewrite: () => rpc.pathname + rpc.search,
    };
  }
  return {
    base: isBuild ? '/solcrow/' : '/',
    define: {
      __SOLANA_CLUSTER__: JSON.stringify(cluster),
      __SOLCROW_API_URL__: JSON.stringify(isBuild ? api.href.replace(/\/$/, '') : '/api/solcrow'),
      __SOLANA_RPC_URL__: JSON.stringify(isBuild ? rpc.href : '/api/rpc'),
    },
    server: { proxy },
    preview: { proxy },
  };
});

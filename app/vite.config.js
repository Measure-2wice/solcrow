import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode, command, isPreview }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const cluster = env.SOLANA_CLUSTER || 'devnet';
  if (!['devnet', 'localnet'].includes(cluster)) {
    throw new Error('SOLANA_CLUSTER must be devnet or localnet');
  }

  const api = new URL(env.SOLCROW_API_URL || 'http://127.0.0.1:3000');
  const rpc = env.SOLANA_RPC_URL ? new URL(env.SOLANA_RPC_URL) : undefined;
  if ((command === 'serve' || isPreview) && !rpc) {
    throw new Error('Set SOLANA_RPC_URL in .env.local before starting Solaward');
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
    define: { __SOLANA_CLUSTER__: JSON.stringify(cluster) },
    server: { proxy },
    preview: { proxy },
  };
});

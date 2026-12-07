# Solaward

Solaward uses the Solcrow REST API to look up escrows and build transactions for creating, claiming, and refunding them. The browser checks and simulates each transaction, shows its details, then asks Phantom to sign. Solaward sends the signed transaction to the configured RPC and checks confirmation by signature.

## Run locally

Use Node.js 22.12 or later and the Phantom browser extension.

1. Start the Solcrow REST API with `SOLANA_RPC_URL` set to an RPC for the cluster where the Solcrow program is deployed.
2. In Solaward, run `npm ci` and copy `.env.example` to `.env.local`. Set `SOLANA_RPC_URL` to the **same RPC** as Solcrow. Set `SOLCROW_API_URL` if the API is on a different origin. Keep `SOLANA_CLUSTER=devnet` unless both services use a local validator. Localnet signing requires Phantom to advertise localnet support.
3. Run `npm run dev` and open [localhost:5173](http://localhost:5173). For devnet, enable testnet mode in Phantom and select Solana Devnet.
4. Connect Phantom and choose **Create**, **Claim**, **Refund**, or **Look up**. For Create, use the mint address of a token held by your Phantom account and enter the amount in base units. A token with six decimals uses `1000000` base units for one token. Keep the maker address and seed to find the escrow later.

The signing wallet needs SOL for fees and any account rent charged by the action. If submission is uncertain, use **Check confirmation** to look up the existing signature.

## Build

For local development and preview, Vite proxies `/api/solcrow` and `/api/rpc` using the URLs in `.env.local`.

For GitHub Pages, build with the public API and an HTTPS RPC URL:

```bash
SOLCROW_API_URL=https://solcrow-bf9eaa85e520.herokuapp.com \
SOLANA_RPC_URL=https://api.devnet.solana.com \
npm run build
```

The production bundle uses those URLs directly and targets the `/solcrow/` project-site path. The API allows browser requests only from `https://measure-2wice.github.io`; RPC URLs and API URLs embedded in a static build are public.

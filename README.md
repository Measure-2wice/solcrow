# Anchor Escrow

A trustless token move (escrow) program built with [Anchor](https://www.anchor-lang.com/) on Solana. Demonstrates PDAs as custodial vaults, `transfer_checked` CPIs, and the token interface — works with both legacy SPL Token and Token-2022 mints.

## Why Build an Escrow?

An escrow is one of the best programs to learn when getting started with Solana development. It covers essential concepts including:

- Creating and managing PDAs as custodial token vaults
- Cross-Program Invocations (CPIs) with `transfer_checked`
- Working with the token interface (`TokenInterface`) to support both SPL Token and Token-2022
- Closing accounts and returning rent to the correct party
- Enforcing on-chain invariants with `has_one` constraints

These patterns form the foundation for more complex DeFi programs like AMMs, lending protocols, and order books.

## Overview

Two parties — a **maker** and a **taker** — can move tokens without trusting each other or a third party. The maker deposits token A into a program-controlled vault and chooses when it becomes claimable. Any taker can complete the move after that time. The maker can reclaim their tokens at any time.

```
Maker deposits token A  →  vault (PDA-owned)
                                      ↓  vault releases token A to taker
                                      ↓  escrow + vault accounts closed, rent returned
```

## Program ID

```
kWEt7FsG2q3uhWYKadycaobTVK4AtqBkxQxiTRvBzUF
```

## Prerequisites

- [Rust](https://rustup.rs/)
- [Solana CLI](https://solana.com/developers/guides/getstarted/setup-local-development)
- [Anchor CLI](https://www.anchor-lang.com/docs/installation) v1.0.0-rc.2
- [Node.js](https://nodejs.org/) + [Yarn](https://yarnpkg.com/)

## Building

```bash
anchor build
```

## Testing

```bash
anchor test
```

## JavaScript API service

The Node.js service exposes escrow reads and transaction-building endpoints. It derives
the program accounts from the escrow IDL and supports both SPL Token and Token-2022 mints.
It never stores wallet keys or submits transactions: transaction endpoints return a
base64-encoded, unsigned legacy transaction for the caller's wallet to review, sign, and
submit.

```bash
yarn install
SOLANA_RPC_URL=http://127.0.0.1:8899 yarn start
```

Set `SOLANA_RPC_URL` explicitly to the intended cluster. The service listens on port
`3000` by default; set `PORT` to change it.

| Method | Path | Request |
|--------|------|---------|
| `GET` | `/health` | — |
| `GET` | `/escrows/:maker/:seed` | — |
| `POST` | `/escrows/make/transaction` | `{ "maker": "<pubkey>", "mint": "<pubkey>", "seed": "42", "amount": "1000000", "unlockAt": "4102444800" }` |
| `POST` | `/escrows/take/transaction` | `{ "maker": "<pubkey>", "taker": "<pubkey>", "seed": "42" }` |
| `POST` | `/escrows/refund/transaction` | `{ "maker": "<pubkey>", "seed": "42" }` |

Amounts and seeds are raw integer token units and should be sent as decimal strings to
preserve the full `u64` range. `unlockAt` is a future Unix timestamp in seconds. A make
transaction idempotently creates the maker's associated token account if it is missing; the
maker pays its rent and must still hold enough tokens for
the deposit. The transaction response contains `transaction` (base64), `blockhash`,
`lastValidBlockHeight`, and `transactionVersion`. The maker/taker named in the request must
sign with their wallet; the service only builds the transaction.

Run the JavaScript service tests with:

```bash
yarn test
```

## Run the Solaward app

Use Node.js 22.12 or later and the Phantom browser extension. From the repository
root, start the API in one terminal with an RPC URL for the cluster where the
escrow program is deployed:

```bash
yarn install
SOLANA_RPC_URL='<your devnet RPC URL>' yarn start
```

In a second terminal, set up the frontend:

```bash
cd app
npm install
cp -n .env.example .env.local
```

Set `SOLANA_RPC_URL` in `app/.env.local` to the same RPC URL used by the API.
The defaults are `SOLANA_CLUSTER=devnet` and `SOLCROW_API_URL=http://127.0.0.1:3000`.
If you use a local validator for both services, set `SOLANA_CLUSTER=localnet`.
The mint must exist on that RPC and be owned by the token program used to create its
associated token account; the app checks this before simulation.
Signing on localnet requires Phantom to advertise localnet support.

```bash
npm run dev
```

Open [localhost:5173](http://localhost:5173). For devnet, enable testnet mode in
Phantom and select Solana Devnet, then connect your wallet. The signing wallet
needs SOL on the selected cluster to pay fees and any account rent.

## Instructions

### `make`

Opens an escrow. The maker deposits `amount` of token A into a vault.

| Argument  | Type | Description                                          |
|-----------|------|------------------------------------------------------|
| `seed`      | u64  | Arbitrary value used as a PDA seed; allows a maker to run multiple escrows simultaneously |
| `amount`    | u64  | Amount of token A to deposit into the vault          |
| `unlock_at` | i64  | Future Unix timestamp (seconds) when takers may claim |

The `amount` must be greater than zero, and `unlock_at` must be in the future.

### `take`

Completes the move at or after `unlock_at`:

1. Transfers the full vault balance of token A from the vault to the taker
2. Closes the vault account (rent → maker)
3. Closes the escrow account (rent → maker)

### `refund`

Cancels the escrow. Only the original maker can call this:

1. Transfers the full vault balance of token A back to the maker
2. Closes the vault account (rent → maker)
3. Closes the escrow account (rent → maker)

## Accounts

### `Escrow` — PDA seeds: `["escrow", maker_pubkey, seed (little-endian u64)]`

| Field     | Type   | Description                                   |
|-----------|--------|-----------------------------------------------|
| `seed`      | u64    | PDA seed chosen by the maker                  |
| `maker`     | Pubkey | The wallet that created the escrow            |
| `mint`      | Pubkey | The token the maker is offering               |
| `amount`    | u64    | Token A amount deposited into the vault       |
| `unlock_at` | i64    | Unix timestamp when `take` becomes available |
| `bump`      | u8     | PDA bump seed                                 |

### Vault

An associated token account owned by the `Escrow` PDA, holding the deposited token A. Closed when the swap completes or is refunded.

## Token Interface

The program uses `TokenInterface` / `InterfaceAccount<Mint>` / `InterfaceAccount<TokenAccount>` rather than the concrete SPL Token types. This means the same program handles both **legacy SPL Token** and **Token-2022** mints without any changes.

## Error Codes

| Code           | Message          |
|----------------|------------------|
| `InvalidAmount` | Invalid amount  |
| `InvalidMaker`  | Invalid maker   |
| `InvalidMint`  | Invalid mint |
| `UnlockInThePast` | Unlock time must be in the future |
| `StillLocked` | Escrow is still locked |

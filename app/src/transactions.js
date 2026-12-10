import {
  address,
  compileTransaction,
  createClient,
  createSolanaRpc,
  decompileTransactionMessage,
  getAddressEncoder,
  getBase58Decoder,
  getCompiledTransactionMessageDecoder,
  getI64Encoder,
  getProgramDerivedAddress,
  getTransactionDecoder,
  getTransactionEncoder,
  getU64Encoder,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit';

export const cluster = __SOLANA_CLUSTER__;
const rpc = createClient().use(() => ({
  rpc: createSolanaRpc(__SOLANA_RPC_URL__),
})).rpc;
const apiUrl = __SOLCROW_API_URL__;

const program = address('kWEt7FsG2q3uhWYKadycaobTVK4AtqBkxQxiTRvBzUF');
const associated = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const system = '11111111111111111111111111111111';
const tokens = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const discriminators = {
  make: [138, 227, 232, 77, 223, 166, 96, 197],
  take: [149, 226, 52, 104, 6, 142, 230, 39],
  refund: [2, 96, 183, 251, 63, 208, 46, 46],
};
const addressBytes = getAddressEncoder();
const u64Bytes = getU64Encoder();
const i64Bytes = getI64Encoder();

export function integer(value, label, positive = false) {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) {
    throw new Error(`${label} must be a whole number.`);
  }
  const number = BigInt(value);
  if (number > (1n << 64n) - 1n || (positive && number === 0n)) {
    throw new Error(`${label} is outside the allowed range.`);
  }
  return number.toString();
}

export async function api(path, body) {
  const response = await fetch(`${apiUrl}${path}`, body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.error || `Solcrow API returned HTTP ${response.status}.`);
  }
  return data;
}

function equal(left, right) {
  return left?.length === right.length && right.every((value, index) => left[index] === value);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function pda(programAddress, seeds) {
  return getProgramDerivedAddress({ programAddress, seeds }).then(([result]) => result);
}

function ata(owner, mint, tokenProgram) {
  return pda(associated, [owner, tokenProgram, mint].map((key) => addressBytes.encode(key)));
}

export function escrowAddress(maker, seed) {
  return pda(program, ['escrow', addressBytes.encode(maker), u64Bytes.encode(BigInt(seed))]);
}

export async function lookup(maker, seed) {
  const escrow = await api(`/escrows/${maker}/${seed}`);
  assert(escrow.maker === maker && escrow.seed === seed && escrow.address === await escrowAddress(maker, seed),
    'Solcrow returned a different escrow than requested.');
  assert(tokens.includes(escrow.tokenProgram), 'Solcrow returned an unsupported escrow token program.');
  address(escrow.mint);
  integer(escrow.amount, 'Amount', true);
  integer(escrow.unlockAt, 'Unlock time', true);
  assert(escrow.vault === await ata(escrow.address, escrow.mint, escrow.tokenProgram),
    'Solcrow returned a vault address that does not match the escrow.');
  return escrow;
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));
}

function toBase64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

function assertInstruction(message, instruction, owner, accounts, data) {
  const label = owner === associated ? 'token account setup' : 'escrow';
  assert(instruction && message.staticAccounts[instruction.programAddressIndex] === owner,
    `Solcrow returned an unexpected program for the ${label} instruction.`);
  const actual = (instruction.accountIndices ?? []).map((index) => message.staticAccounts[index]);
  assert(equal(actual, accounts), `Solcrow returned unexpected accounts for the ${label} instruction.`);
  assert(equal(instruction.data, data), `Solcrow returned unexpected data for the ${label} instruction.`);
}

let networkVerified;
async function simulate(wire) {
  const { value } = await rpc.simulateTransaction(wire, {
    encoding: 'base64', commitment: 'confirmed', sigVerify: false,
  }).send();
  if (value.err) {
    const details = JSON.stringify(value.err, (_key, field) =>
      typeof field === 'bigint' ? field.toString() : field);
    const logs = value.logs?.slice(-12).join('\n');
    throw new Error(logs ? `Simulation failed (${details}).\n${logs}` : `Simulation failed (${details}).`);
  }
  return value;
}

export async function prepare(action, input, payer, escrow) {
  const result = await api(`/escrows/${action}/transaction`, input);
  assert(result.transactionVersion === 'legacy' && Number.isSafeInteger(result.lastValidBlockHeight) &&
    result.lastValidBlockHeight > 0 && typeof result.transaction === 'string' && result.transaction.length <= 1644,
  'Solcrow returned invalid transaction metadata.');

  const bytes = fromBase64(result.transaction);
  const transaction = getTransactionDecoder().decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  assert(message.version === 'legacy' && message.staticAccounts[0] === payer &&
    message.header.numSignerAccounts === 1 && message.lifetimeToken === result.blockhash,
  'Solcrow returned an unexpected transaction format, signer, or blockhash.');

  const mint = escrow?.mint ?? input.mint;
  const derivedEscrow = escrow?.address ?? await escrowAddress(input.maker, input.seed);
  const make = action === 'make';
  const instructions = message.instructions;
  const escrowInstruction = instructions[make ? 1 : 0];
  assert(instructions.length === (make ? 2 : 1) && escrowInstruction,
    'Solcrow returned an unexpected number of instructions for this escrow action.');
  const tokenProgramIndex = action === 'take' ? 7 : 6;
  const tokenProgram = message.staticAccounts[escrowInstruction.accountIndices?.[tokenProgramIndex]];
  assert(tokens.includes(tokenProgram) && (!escrow || tokenProgram === escrow.tokenProgram),
    'Solcrow returned an unexpected token program for this escrow action.');

  const [payerAta, vault] = await Promise.all([ata(payer, mint, tokenProgram), ata(derivedEscrow, mint, tokenProgram)]);
  const data = [...discriminators[action]];
  let accounts;
  if (make) {
    data.push(
      ...u64Bytes.encode(BigInt(input.seed)),
      ...u64Bytes.encode(BigInt(input.amount)),
      ...i64Bytes.encode(BigInt(input.unlockAt)),
    );
    assertInstruction(message, instructions[0], associated, [payer, payerAta, payer, mint, system, tokenProgram], [1]);
    accounts = [payer, derivedEscrow, mint, payerAta, vault];
  } else if (action === 'take') {
    accounts = [payer, input.maker, derivedEscrow, mint, vault, payerAta];
  } else {
    accounts = [payer, derivedEscrow, mint, vault, payerAta];
  }
  assertInstruction(message, escrowInstruction, program, [...accounts, associated, tokenProgram, system], data);

  networkVerified ??= rpc.getGenesisHash().send().then((hash) => {
    const knownPublic = ['EtWTRABZaYq6iMfeYKouRu166VU2xqa1', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z'];
    const devnet = hash.startsWith(knownPublic[0]);
    if (cluster === 'devnet' ? !devnet : knownPublic.some((prefix) => hash.startsWith(prefix))) {
      throw new Error('The configured RPC does not match the displayed cluster.');
    }
  }).catch((error) => {
    networkVerified = undefined;
    throw error;
  });
  await networkVerified;
  const { value: mintAccount } = await rpc.getAccountInfo(mint, {
    encoding: 'base64',
    commitment: 'confirmed',
  }).send();
  assert(mintAccount, 'Mint is missing from the selected network. Check that the Solcrow API and app use the same RPC network.');
  assert(mintAccount.owner === tokenProgram,
    `Mint is owned by ${mintAccount.owner} on the selected network, but the transaction uses ${tokenProgram}. Check that the Solcrow API and app use the same RPC network.`);

  const { value: latestBlockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const freshMessage = setTransactionMessageLifetimeUsingBlockhash(
    latestBlockhash,
    decompileTransactionMessage(message, {
      lastValidBlockHeight: BigInt(result.lastValidBlockHeight),
    }),
  );
  const freshTransaction = compileTransaction(freshMessage);
  const { unitsConsumed } = await simulate(toBase64(getTransactionEncoder().encode(freshTransaction)));
  assert(typeof unitsConsumed === 'bigint' && unitsConsumed > 0n && unitsConsumed <= 1_400_000n,
    'Simulation succeeded, but the RPC returned a missing or invalid compute unit count.');
  const limit = Math.min(1_400_000, Math.ceil(Number(unitsConsumed) * 1.15));
  const lastValidBlockHeight = latestBlockhash.lastValidBlockHeight;
  const budgetedMessage = setTransactionMessageComputeUnitLimit(
    limit, freshMessage,
  );
  // Set the price before review so the wallet sees an explicit priority fee.
  const withBudget = compileTransaction(setTransactionMessageComputeUnitPrice(0n, budgetedMessage));
  const unsigned = getTransactionEncoder().encode(withBudget);
  await simulate(toBase64(unsigned));
  return {
    bytes: unsigned,
    messageBytes: withBudget.messageBytes,
    lastValidBlockHeight,
    mint,
    tokenProgram,
    amount: escrow?.amount ?? input.amount,
    unlockAt: input.unlockAt,
    recipient: make ? vault : payer,
    escrow: derivedEscrow,
    feePayer: payer,
  };
}

export async function sign(review, wallet, account) {
  const blockHeight = await rpc.getBlockHeight({ commitment: 'confirmed' }).send();
  if (blockHeight > review.lastValidBlockHeight) {
    throw new Error('The transaction expired. Review it again for a fresh blockhash.');
  }
  if (!wallet.accounts.includes(account)) throw new Error('Phantom account changed. Review the transaction again.');
  const [output] = await wallet.features['solana:signTransaction'].signTransaction({
    account, chain: `solana:${cluster}`, transaction: review.bytes,
  });
  const signed = getTransactionDecoder().decode(output.signedTransaction);
  if (!equal(signed.messageBytes, review.messageBytes)) {
    const decoder = getCompiledTransactionMessageDecoder();
    const reviewed = decoder.decode(review.messageBytes);
    const returned = decoder.decode(signed.messageBytes);
    const programs = (message) => message.instructions
      .map((instruction) => message.staticAccounts[instruction.programAddressIndex] ?? 'lookup table account')
      .join(', ');
    throw new Error([
      'Phantom changed the reviewed transaction. Submission blocked.',
      `Message version: ${reviewed.version} → ${returned.version}`,
      `Blockhash: ${reviewed.lifetimeToken === returned.lifetimeToken ? 'unchanged' : 'changed'}`,
      `Reviewed instruction programs: ${programs(reviewed)}`,
      `Signed instruction programs: ${programs(returned)}`,
    ].join('\n'));
  }
  const signature = signed.signatures[review.feePayer];
  assert(signature?.some((byte) => byte !== 0), 'Phantom did not return a signature for the reviewed fee payer.');
  return {
    signature: getBase58Decoder().decode(signature),
    wire: toBase64(output.signedTransaction),
    lastValidBlockHeight: review.lastValidBlockHeight,
  };
}

export async function submit(signed) {
  const signature = await rpc.sendTransaction(signed.wire, {
    encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 0n,
  }).send();
  if (signature !== signed.signature) throw new Error('RPC returned an unexpected signature.');
}

export async function confirmation(signed) {
  const getStatus = async () => (await rpc.getSignatureStatuses([signed.signature], {
    searchTransactionHistory: true,
  }).send()).value[0];
  const state = await getStatus();
  if (state?.confirmationStatus === 'confirmed' || state?.confirmationStatus === 'finalized') {
    return state.err ? 'failed' : 'confirmed';
  }
  if (!state && await rpc.getBlockHeight({ commitment: 'confirmed' }).send() > signed.lastValidBlockHeight &&
    !await getStatus()) return 'expired';
  return 'pending';
}

import { address } from '@solana/kit';
import { getWallets } from '@wallet-standard/app';
import { cluster, confirmation, integer, lookup, prepare, sign, submit } from './transactions.js';
import './style.css';

const byId = (id) => document.getElementById(id);
const form = byId('escrow-form');
const tabs = [...document.querySelectorAll('[data-action]')];
const walletButton = byId('wallet');
const prepareButton = byId('prepare');
const signButton = byId('sign');
const checkButton = byId('check');
const labels = {
  make: ['Create escrow', 'Deposit tokens into a new escrow. Keep the seed for lookup and refund.'],
  take: ['Claim escrow', 'Enter the maker’s address and seed. Tokens are claimable after the escrow unlocks.'],
  refund: ['Refund escrow', 'Enter the seed for an escrow created by your connected wallet.'],
  lookup: ['Look up escrow', 'Find an escrow by its maker address and seed.'],
};

const registry = getWallets();
let action = 'make';
let wallet;
let account;
let unsubscribe;
let review;
let pending;
let busy = false;

byId('cluster').textContent = cluster === 'devnet' ? 'Devnet' : 'Localnet';

function status(message, error = false) {
  const node = byId('status');
  node.textContent = message;
  node.dataset.error = String(error);
}

function showDetails(entries) {
  const details = byId('details');
  details.replaceChildren();
  for (const [label, value] of entries) {
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    details.append(term, description);
  }
  details.hidden = !entries.length;
}

function updateControls() {
  for (const button of tabs) button.disabled = busy;
  for (const input of form.elements) input.disabled = busy || input.closest('label')?.hidden === true;
  walletButton.disabled = busy;
  walletButton.textContent = account ? `Disconnect ${account.address.slice(0, 4)}…${account.address.slice(-4)}` : 'Connect Phantom';
  walletButton.title = account?.address ?? '';
  prepareButton.disabled = busy || (!!pending && action !== 'lookup');
  prepareButton.textContent = action === 'lookup' ? 'Look up escrow' : 'Review transaction';
  signButton.disabled = busy;
  signButton.hidden = !review;
  checkButton.disabled = busy;
  checkButton.hidden = !pending;
}

function clearReview() {
  review = undefined;
  if (!pending) {
    byId('receipt-note').textContent = 'Prepare an escrow action to see the transaction details here.';
    showDetails([]);
    status('');
  }
  updateControls();
}

function select(next) {
  action = next;
  byId('action-title').textContent = labels[action][0];
  byId('action-description').textContent = labels[action][1];
  byId('maker-field').hidden = !['take', 'lookup'].includes(action);
  byId('mint-field').hidden = action !== 'make';
  byId('amount-field').hidden = action !== 'make';
  byId('unlock-field').hidden = action !== 'make';
  byId('generate').hidden = action !== 'make';
  for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.action === action));
  clearReview();
}

function setAccount(next) {
  if (account?.address !== next?.address) clearReview();
  account = next;
  updateControls();
}

function generate() {
  form.elements.seed.value = crypto.getRandomValues(new BigUint64Array(1))[0].toString();
  clearReview();
}

async function run(work, onError = (error) => status(error.message || String(error), true)) {
  if (busy) return;
  busy = true;
  updateControls();
  try {
    await work();
  } catch (error) {
    onError(error);
  } finally {
    busy = false;
    updateControls();
  }
}

walletButton.addEventListener('click', () => run(async () => {
  if (account) {
    await wallet.features['standard:disconnect']?.disconnect();
    unsubscribe?.();
    wallet = undefined;
    setAccount(undefined);
    return;
  }
  const phantom = registry.get().find((candidate) => candidate.name === 'Phantom');
  if (!phantom) throw new Error('Open Solaward in a browser with the Phantom extension installed.');
  const signing = phantom.features['solana:signTransaction'];
  if (!signing?.supportedTransactionVersions.includes('legacy')) {
    throw new Error('Update Phantom to enable signing for Solcrow transactions.');
  }
  if (!phantom.chains.includes(`solana:${cluster}`)) {
    throw new Error(`This Phantom installation does not support signing on ${cluster}.`);
  }
  const { accounts } = await phantom.features['standard:connect'].connect();
  const solanaAccount = (entries) => entries.find((entry) =>
    entry.chains.includes(`solana:${cluster}`) && entry.features.includes('solana:signTransaction'));
  const connected = solanaAccount(accounts);
  if (!connected) throw new Error(`Switch Phantom to ${cluster} and connect a Solana account.`);
  wallet = phantom;
  unsubscribe?.();
  unsubscribe = wallet.features['standard:events'].on('change', ({ accounts: changed }) => {
    if (changed) setAccount(solanaAccount(changed));
  });
  if (!pending) status('');
  setAccount(connected);
}));

for (const button of tabs) button.addEventListener('click', () => select(button.dataset.action));
form.addEventListener('input', clearReview);
byId('generate').addEventListener('click', generate);

function escrowDetails(escrow) {
  return [
    ['Escrow', escrow.address],
    ['Maker', escrow.maker],
    ['Seed', escrow.seed],
    ['Token mint', escrow.mint],
    ['Token program', escrow.tokenProgram],
    ['Amount in base units', escrow.amount],
    ['Take available at', new Date(Number(escrow.unlockAt) * 1000).toLocaleString()],
    ['Vault', escrow.vault],
  ];
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(form);
  void run(async () => {
    clearReview();
    const signer = account;
    if (action !== 'lookup' && !signer) throw new Error('Connect Phantom to review this transaction.');
    const maker = ['take', 'lookup'].includes(action) ? address(data.get('maker').trim()) : signer.address;
    const seed = integer(data.get('seed'), 'Escrow seed');
    const input = { maker, seed };
    if (action === 'make') {
      input.mint = address(data.get('mint').trim());
      input.amount = integer(data.get('amount'), 'Amount', true);
      const unlockAtMilliseconds = Date.parse(data.get('unlockAt'));
      if (!Number.isFinite(unlockAtMilliseconds) || unlockAtMilliseconds <= Date.now()) {
        throw new Error('Choose a future time for the escrow unlock.');
      }
      input.unlockAt = String(Math.floor(unlockAtMilliseconds / 1000));
    } else if (action === 'take') {
      input.taker = signer.address;
    }
    status('Loading from Solcrow…');
    const escrow = action === 'make' ? undefined : await lookup(maker, seed);
    if (action === 'lookup') {
      byId('receipt-note').textContent = 'Escrow details from Solcrow.';
      showDetails(escrowDetails(escrow));
      status(pending ? `Confirmation pending for ${pending.signature}.` : '');
      return;
    }

    status('Verifying and simulating the transaction…');
    const prepared = await prepare(action, input, signer.address, escrow);
    if (account !== signer) throw new Error('Phantom account changed. Review the transaction again.');
    review = prepared;
    showDetails([
      ['Action', labels[action][0]],
      ['Escrow', prepared.escrow],
      ['Seed', seed],
      [action === 'make' ? 'Recipient vault' : 'Recipient wallet', prepared.recipient],
      ['Amount in base units', prepared.amount],
      ...(action === 'make'
        ? [['Take available at', new Date(Number(prepared.unlockAt) * 1000).toLocaleString()]]
        : []),
      ['Token mint', prepared.mint],
      ['Token program', prepared.tokenProgram],
      ['Fee payer', prepared.feePayer],
      ['Priority fee', '0 lamports'],
      ['Network', cluster],
    ]);
    byId('receipt-note').textContent = 'Simulation passed. Review these details before signing.';
    status('');
  });
});

async function checkConfirmation() {
  for (let attempt = 0; attempt < 8; attempt++) {
    const result = await confirmation(pending);
    const signature = pending.signature;
    if (result === 'confirmed') {
      pending = undefined;
      byId('receipt-note').textContent = 'Transaction confirmed.';
      status(`Signature: ${signature}`);
      return;
    }
    if (result === 'failed' || result === 'expired') {
      pending = undefined;
      byId('receipt-note').textContent = result === 'failed' ? 'Transaction failed on-chain.' : 'Transaction expired without confirmation.';
      status(`Signature: ${signature}`, true);
      return;
    }
    if (attempt < 7) await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  status(`Confirmation pending for ${pending.signature}. Check confirmation before trying again.`);
}

function pendingError(error) {
  status(pending ? `Confirmation unavailable for ${pending.signature}. Check confirmation before trying again.`
    : error.message || String(error), true);
}

signButton.addEventListener('click', () => run(async () => {
  if (!review || !account || pending) return;
  status('Waiting for Phantom approval…');
  const currentAccount = account;
  const selected = review;
  const signed = await sign(selected, wallet, currentAccount);
  if (account !== currentAccount || review !== selected) throw new Error('Phantom account changed. Review the transaction again.');
  pending = signed;
  review = undefined;
  byId('receipt-note').textContent = 'Signed in Phantom. Waiting for confirmation.';
  status(`Submitting ${signed.signature}…`);
  try {
    await submit(signed);
  } catch (error) {
    status(`Submission response unavailable for ${signed.signature}. Checking confirmation…`, true);
  }
  await checkConfirmation();
}, pendingError));

checkButton.addEventListener('click', () => run(checkConfirmation, pendingError));
select('make');
generate();

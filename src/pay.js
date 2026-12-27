// One-time Pro unlocks and optional +500 cloud AI brief packs, sold through Stripe Managed Payments where available
// (the merchant of record: it handles tax, receipts and disputes). Stripe's API needs a secret key, so Tabdial talks to its own site instead (tabdial/web/api/purchases.js in
// this repo), which links a random purchase id to the Stripe payment. The id lives in sync storage, so a purchase follows
// the user to their other computers through Chrome sync; other browsers unlock by signing in with the Google account the
// buyer backs up to, or with the license key the thank-you page shows after payment.
import { t } from './i18n.js';

const API = 'https://nexuscortex.dev/api/tabdial';
const KEY = 'purchaseId';

export const storedPurchaseId = async () => (await chrome.storage.sync.get(KEY))[KEY] || null;

export async function purchaseId() {
  const id = await storedPurchaseId();
  if (id) return id;
  const created = crypto.randomUUID();
  await chrome.storage.sync.set({ [KEY]: created });
  return created;
}

async function answer(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || t('paymentServiceError', res.status));
    err.status = res.status;
    throw err;
  }
  return body;
}

const PERIODS = ['pack', 'trial'];
const numberOrNull = (value) => Number.isFinite(value) ? value : null;

function normalizeEntitlement(body = {}) {
  const paid = Boolean(body.paid);
  const tier = paid ? 'pro' : 'free';
  const cloud = body.cloudAi && typeof body.cloudAi === 'object' && !Array.isArray(body.cloudAi) ? {
    limit: numberOrNull(body.cloudAi.limit),
    used: numberOrNull(body.cloudAi.used),
    remaining: numberOrNull(body.cloudAi.remaining),
    period: PERIODS.includes(body.cloudAi.period) ? body.cloudAi.period : null,
  } : null;
  return {
    paid,
    tier,
    proLocal: body.proLocal === undefined ? paid : Boolean(body.proLocal),
    cloudAi: cloud,
    packAvailable: body.packAvailable === true,
  };
}

export const hasAnyPurchase = (entitlement) => Boolean(entitlement?.paid || entitlement?.cloudAi?.period === 'pack');
export const hasPurchase = async () => hasAnyPurchase(await getEntitlementCached());

// Asks this purchase id's entitlement and remembers the answer (read with isPaid) for offline use.
// The whole entitlement goes with it: tier, local Pro access, cloud-brief allowance, and whether brief packs are open.
// Without an id the user has never opened the payment page or entered a key, so there is nothing to ask.
export async function refreshEntitlement() {
  const id = await storedPurchaseId();
  if (!id) return null;
  const entitlement = normalizeEntitlement(await answer(await fetch(`${API}/paid?id=${id}`)));
  await chrome.storage.local.set({ paid: entitlement.paid, entitlement });
  return entitlement;
}

export async function checkPaid() {
  return Boolean((await refreshEntitlement())?.paid);
}

// The entitlement exactly as checkPaid last heard it. Browsers unlocked before tiers existed have only the paid flag;
// for them that flag still means Pro, and free means free.
export async function getEntitlementCached() {
  const got = await chrome.storage.local.get(['entitlement', 'paid']);
  if (got.entitlement && typeof got.entitlement === 'object' && !Array.isArray(got.entitlement)) return normalizeEntitlement(got.entitlement);
  const paid = Boolean(got.paid);
  return normalizeEntitlement({ paid, tier: paid ? 'pro' : 'free', proLocal: paid });
}

// A refund ends the unlock everywhere, so a browser with Pro or a brief pack asks again once a day (the first new
// tab of the day does). A purely free browser still makes no request.
export async function recheckPaid() {
  const { paid, entitlement, paidCheckedAt = 0 } = await chrome.storage.local.get(['paid', 'entitlement', 'paidCheckedAt']);
  if (!(paid || entitlement?.cloudAi?.period === 'pack') || Date.now() - paidCheckedAt < 864e5) return;
  await chrome.storage.local.set({ paidCheckedAt: Date.now() }); // first: one try a day, even when offline
  await checkPaid().catch(() => {});
}

// A cloud brief's own answer is the freshest quota signal there is. Merge it into the cached entitlement without
// touching paid/proLocal: a brief pack is cloud credit, never the local Pro unlock.
export async function noteBriefQuota({ remaining, tier, period, limit, packAvailable } = {}) {
  const current = await getEntitlementCached();
  const cloud = current.cloudAi ? { ...current.cloudAi } : { limit: null, used: null, remaining: null, period: null };
  if (Number.isFinite(remaining)) cloud.remaining = remaining;
  if (Number.isFinite(limit)) cloud.limit = limit;
  if (PERIODS.includes(period)) cloud.period = period;
  const next = {
    ...current,
    tier: ['free', 'pro'].includes(tier) ? tier : current.tier,
    cloudAi: cloud,
    packAvailable: typeof packAvailable === 'boolean' ? packAvailable : current.packAvailable,
  };
  await chrome.storage.local.set({ entitlement: next });
  return next;
}

// Out of cloud AI credits, in the page's language, told apart as the server's limitErrorMessage (web/api/purchases.js)
// does. Any other code keeps the server's own words.
export function aiLimitText({ code, remaining, required, tier, packAvailable, message } = {}) {
  if (code === 'free_pool_exhausted') return t('aiFreePoolFull');
  if (code !== 'limit_reached') return message || '';
  if (remaining > 0) return t('briefInsufficientCredits', remaining, required || 10);
  if (tier === 'pro') return t(packAvailable ? 'aiOutProPack' : 'aiOutPro');
  return t(packAvailable ? 'aiOutFreePack' : 'aiOutFree');
}

export const isPaid = async () => Boolean((await chrome.storage.local.get('paid')).paid);
export const hasAskedToPay = async () => Boolean(await storedPurchaseId());

// Sort (sort.js): the site checks that this id is paid, then asks Jev. Plain text, not JSON, so no CORS preflight.
export async function askSort(request) {
  return answer(await fetch(`${API}/sort`, { method: 'POST', body: JSON.stringify({ id: await purchaseId(), ...request }) }));
}

export async function openPaymentPage(plan = '') {
  const params = new URLSearchParams({ id: await purchaseId() });
  // The one-time unlock needs no plan parameter; the optional brief pack does. The site chooses currency and payment
  // methods itself, so Simplified Chinese users reach the same RMB/card choice page as everyone else.
  if (plan === 'pack_500') params.set('plan', plan);
  await chrome.tabs.create({ url: `${API}/buy?${params}` });
}

// Called with a Google sign-in (drive.js): the site remembers that this account has Pro or a brief pack, or lends
// the account's orders to this browser. The fresh entitlement, not the bind call's paid flag alone, decides what this
// browser owns: a pack by itself must never be mistaken for the local Pro unlock.
export async function linkGoogleAccount(idToken) {
  const body = new URLSearchParams({ id: await purchaseId(), idToken });
  await answer(await fetch(`${API}/account`, { method: 'POST', body }));
  return refreshEntitlement();
}

// For a browser the purchase didn't reach through Chrome sync (Edge, or sync off): the key from the thank-you page.
export async function unlockWithKey(key) {
  const body = new URLSearchParams({ id: await purchaseId(), key: key.trim() });
  await answer(await fetch(`${API}/license`, { method: 'POST', body }));
  return refreshEntitlement();
}

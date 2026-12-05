export const WHATS_NEW_ID = 'pro-suite-1';

export function shouldShowWhatsNew(stored) {
  return Boolean(stored && stored.whatsNewPending === WHATS_NEW_ID && stored.whatsNewSeen !== WHATS_NEW_ID);
}

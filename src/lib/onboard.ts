export const ONBOARD_STORAGE_KEY = "sol.new.onboard.done";
export const ONBOARD_COOKIE = "sol_new_onboard_done";

/** Mark first-time onboarding complete so `/` goes to the wallet, not /onboard. */
export function markOnboardDone() {
  try {
    localStorage.setItem(ONBOARD_STORAGE_KEY, "1");
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${ONBOARD_COOKIE}=1; path=/; max-age=31536000; samesite=lax`;
  } catch {
    /* ignore */
  }
}

export function isOnboardDoneLocal(): boolean {
  try {
    return localStorage.getItem(ONBOARD_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

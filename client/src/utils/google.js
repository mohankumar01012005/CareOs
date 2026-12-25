import { authApi } from '../api/auth.api';

/**
 * Sign in with Google: this browser keeps a secret and goes to Google's page, which comes back to
 * /google-login with a ticket. purpose: 'login', or 'delete' to prove who you are before deleting the account.
 */
const KEY = 'careos_google_login';

export async function openGoogle(purpose, from) {
  const { url, secret } = await authApi.startGoogle(`${window.location.origin}/google-login`);
  sessionStorage.setItem(KEY, JSON.stringify({ secret, purpose, from }));
  window.location.assign(url);
}

export function startedGoogle() {
  try {
    return JSON.parse(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export const forgetGoogle = () => sessionStorage.removeItem(KEY);

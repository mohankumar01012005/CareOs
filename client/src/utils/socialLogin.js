import { authApi } from '../api/auth.api';

/**
 * Sign in with Google or Facebook: this browser keeps a secret and goes to their page, which comes back to
 * /google-login or /facebook-login with a ticket. purpose: 'login', or 'delete' to prove who you are before
 * deleting the account.
 */
const key = (provider) => `careos_${provider}_login`;

export const PROVIDER_NAMES = { google: 'Google', facebook: 'Facebook' };

export async function openSocialLogin(provider, purpose, from) {
  const { url, secret } = await authApi.startSocialLogin(provider, `${window.location.origin}/${provider}-login`);
  sessionStorage.setItem(key(provider), JSON.stringify({ secret, purpose, from }));
  window.location.assign(url);
}

export function startedSocialLogin(provider) {
  try {
    return JSON.parse(sessionStorage.getItem(key(provider)));
  } catch {
    return null;
  }
}

export const forgetSocialLogin = (provider) => sessionStorage.removeItem(key(provider));

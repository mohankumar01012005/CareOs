import { apiClient } from './client';

/**
 * Authentication API Service
 */
export const authApi = {
  /**
   * Log in user with email and password
   */
  async login(email, password) {
    const response = await apiClient('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    return response.data;
  },

  /**
   * Register a new Main Caretaker
   */
  async register({ name, email, password, phone, termsVersion }) {
    const response = await apiClient('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password, phone, termsVersion }),
    });
    return response.data;
  },

  /**
   * Email a 6-digit code for setting a new password
   */
  async forgotPassword(email) {
    const response = await apiClient('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    return response.data;
  },

  /**
   * Set a new password with the emailed code (also signs in)
   */
  async resetPassword({ email, code, password }) {
    const response = await apiClient('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email, code, password }),
    });
    return response.data;
  },

  /**
   * What the login page can offer: { phoneLogin, googleLogin, facebookLogin }
   */
  async getOptions() {
    return (await apiClient('/api/auth/options', { method: 'GET' })).data;
  },

  /**
   * Phone login: send a code by SMS, check it, create an account for a new number
   */
  async sendPhoneCode(phone) {
    return (await apiClient('/api/auth/phone/send-code', { method: 'POST', body: JSON.stringify({ phone }) })).data;
  },
  async verifyPhoneCode(phone, code) {
    return (await apiClient('/api/auth/phone/verify', { method: 'POST', body: JSON.stringify({ phone, code }) })).data;
  },
  async registerWithPhone({ signupToken, name, termsVersion }) {
    const body = JSON.stringify({ signupToken, name, termsVersion });
    return (await apiClient('/api/auth/phone/register', { method: 'POST', body })).data;
  },

  /**
   * Turn phone login on or off for my account
   */
  async linkPhone(phone, code) {
    return (await apiClient('/api/auth/phone/link', { method: 'POST', body: JSON.stringify({ phone, code }) })).data;
  },
  async unlinkPhone() {
    return (await apiClient('/api/auth/phone/link', { method: 'DELETE' })).data;
  },

  /**
   * Google / Facebook sign in (provider = "google" or "facebook"): { url, secret } to start; then { ticket, secret } gives a session or the missing step
   */
  async startSocialLogin(provider, returnTo) {
    return (await apiClient(`/api/auth/${provider}/start`, { method: 'POST', body: JSON.stringify({ returnTo }) })).data;
  },
  async exchangeSocialLogin(provider, proof) {
    return (await apiClient(`/api/auth/${provider}/exchange`, { method: 'POST', body: JSON.stringify(proof) })).data;
  },
  async registerWithSocialLogin(provider, input) {
    return (await apiClient(`/api/auth/${provider}/register`, { method: 'POST', body: JSON.stringify(input) })).data;
  },
  async linkSocialLogin(provider, input) {
    return (await apiClient(`/api/auth/${provider}/link`, { method: 'POST', body: JSON.stringify(input) })).data;
  },

  /**
   * Refresh access token
   */
  async refreshToken(refreshToken) {
    const response = await apiClient('/api/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });
    return response.data;
  },

  /**
   * Invalidate session / Log out
   */
  async logout(refreshToken) {
    return apiClient('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });
  },

  /**
   * Get authenticated user profile
   */
  async getMe() {
    const response = await apiClient('/api/auth/me', {
      method: 'GET',
    });
    return response.data;
  },

  /**
   * Change my name and phone ("" clears the phone)
   */
  async updateProfile({ name, phone, smsReminders, weeklyEmail }) {
    const response = await apiClient('/api/auth/me', {
      method: 'PATCH',
      body: JSON.stringify({ name, phone, smsReminders, weeklyEmail }),
    });
    return response.data;
  },

  /** My profile photo (a small JPEG blob) */
  async savePhoto(blob) {
    const body = new FormData();
    body.append('file', blob, 'photo.jpg');
    const response = await apiClient('/api/auth/me/photo', { method: 'POST', body });
    return response.data;
  },

  async removePhoto() {
    const response = await apiClient('/api/auth/me/photo', { method: 'DELETE' });
    return response.data;
  },

  /**
   * Delete my account. proof: { password }, or for an account without a password { code } from an SMS
   * or { googleTicket, googleSecret } / { facebookTicket, facebookSecret } from a new sign in there
   */
  async deleteAccount(proof) {
    const response = await apiClient('/api/auth/me', {
      method: 'DELETE',
      body: JSON.stringify(proof),
    });
    return response.data;
  },
};

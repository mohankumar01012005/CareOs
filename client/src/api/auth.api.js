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
  async register({ name, email, password, phone }) {
    const response = await apiClient('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password, phone }),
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
};

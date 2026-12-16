import React from 'react';
import { Icon } from '../../../components/ui/Icon';

const APP_PACKAGE = 'com.careos.app';
const DOWNLOAD_URL = import.meta.env.VITE_APP_DOWNLOAD_URL || '';

/**
 * Android phones only: open this invite in the CareOS app, or get the app.
 * Kept in simple English + Hindi because the visitor has not chosen a language yet.
 */
export function OpenInApp({ token }) {
  if (!/Android/i.test(navigator.userAgent)) return null;

  const appLink = `intent://invite/${encodeURIComponent(token)}#Intent;scheme=careosmobile;package=${APP_PACKAGE};end`;

  return (
    <div className="space-y-3">
      <a
        href={appLink}
        className="min-h-14 w-full px-4 py-2 rounded-xl bg-primary text-on-primary flex items-center justify-center gap-2.5 text-base font-bold shadow-md"
      >
        <Icon name="open_in_new" size={22} />
        <span className="text-center">
          Open in CareOS app
          <span className="block text-sm font-semibold">CareOS ऐप में खोलें</span>
        </span>
      </a>
      {DOWNLOAD_URL && (
        <a
          href={DOWNLOAD_URL}
          className="min-h-14 w-full px-4 py-2 rounded-xl border border-outline-variant text-on-surface flex items-center justify-center gap-2.5 text-base font-semibold"
        >
          <Icon name="download" size={22} />
          <span className="text-center">
            Don't have the app? Get it
            <span className="block text-sm">ऐप नहीं है? यहाँ से लें</span>
          </span>
        </a>
      )}
      <p className="text-sm text-on-surface-variant text-center">
        Installed the app? Come back and tap this link again. Or join here on the web.
        <span className="block">ऐप डालने के बाद यही लिंक फिर दबाएँ। या नीचे वेब पर ही जुड़ें।</span>
      </p>
    </div>
  );
}

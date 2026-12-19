/** "98765 43210", "098765…", "+91 98765…" → "+919876543210". Null when it is not an Indian mobile number. */
export function indianMobile(value) {
  const match = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(String(value || '').replace(/[\s()-]/g, ''));
  return match ? `+91${match[1]}` : null;
}

/** "+919876543210" → "98765 43210" */
export function showMobile(phone) {
  return String(phone || '').replace(/^\+91(\d{5})(\d{5})$/, '$1 $2');
}

/** Who an invite is for: an email or a phone number. */
export function invitedName(invite) {
  return invite?.phone ? showMobile(invite.phone) : invite?.email;
}

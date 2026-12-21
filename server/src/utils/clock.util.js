/** "20:30" -> "8:30 PM", as the app shows it. */
const formatClock = (time) => {
  const [hour, minute] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) >= 12 ? "PM" : "AM"}`;
};

const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  hi: ["जन॰", "फ़र॰", "मार्च", "अप्रैल", "मई", "जून", "जुल॰", "अग॰", "सित॰", "अक्टू॰", "नव॰", "दिस॰"],
};

/** "2026-12-24" -> "24 Dec" (English) or "24 दिस॰" (Hindi). */
const formatDay = (date, language = "en") => {
  const [, month, day] = (date || "").split("-").map(Number);
  if (!month || !day) return date || "";
  return `${day} ${(MONTHS[language] || MONTHS.en)[month - 1]}`;
};

module.exports = { formatClock, formatDay };

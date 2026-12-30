/** "20:30" -> "8:30 PM", as the app shows it. */
const formatClock = (time) => {
  const [hour, minute] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) >= 12 ? "PM" : "AM"}`;
};

const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  hi: ["जन॰", "फ़र॰", "मार्च", "अप्रैल", "मई", "जून", "जुल॰", "अग॰", "सित॰", "अक्टू॰", "नव॰", "दिस॰"],
  te: ["జన", "ఫిబ్ర", "మార్చి", "ఏప్రి", "మే", "జూన్", "జులై", "ఆగ", "సెప్టెం", "అక్టో", "నవం", "డిసెం"],
  ta: ["ஜன", "பிப்", "மார்", "ஏப்", "மே", "ஜூன்", "ஜூலை", "ஆக", "செப்", "அக்", "நவ", "டிச"],
  kn: ["ಜನ", "ಫೆಬ್ರ", "ಮಾರ್ಚ್", "ಏಪ್ರಿ", "ಮೇ", "ಜೂನ್", "ಜುಲೈ", "ಆಗ", "ಸೆಪ್ಟೆಂ", "ಅಕ್ಟೋ", "ನವೆಂ", "ಡಿಸೆಂ"],
};

/** "2026-12-24" -> "24 Dec" (English) or "24 दिस॰" (Hindi). */
const formatDay = (date, language = "en") => {
  const [, month, day] = (date || "").split("-").map(Number);
  if (!month || !day) return date || "";
  return `${day} ${(MONTHS[language] || MONTHS.en)[month - 1]}`;
};

/** "YYYY-MM-DD" in India, which has no daylight saving. */
const istDate = (moment = Date.now()) => new Date(new Date(moment).getTime() + 330 * 60_000).toISOString().slice(0, 10);

module.exports = { formatClock, formatDay, istDate };

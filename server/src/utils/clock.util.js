/** "20:30" -> "8:30 PM", as the app shows it. */
const formatClock = (time) => {
  const [hour, minute] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) >= 12 ? "PM" : "AM"}`;
};

module.exports = { formatClock };

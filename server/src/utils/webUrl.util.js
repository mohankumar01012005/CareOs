/** The website's address (WEB_APP_URL) for links in emails. Blank when not set; https only, except for local tests. */
const webUrl = () => {
  const url = (process.env.WEB_APP_URL || "").trim().replace(/\/+$/, "");
  return /^https:\/\//.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(url) ? url : "";
};

module.exports = { webUrl };

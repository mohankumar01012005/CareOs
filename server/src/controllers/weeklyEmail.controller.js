const mongoose = require("mongoose");
const User = require("../models/User");
const { isOffToken } = require("../utils/weeklyEmail.util");

const page = (res, status, en, hi, form = "") =>
  res
    .status(status)
    .set({ "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex", "Cache-Control": "no-store" })
    .type("html")
    .send(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CareOS</title></head>
<body style="margin:0;padding:24px;background:#FBF7F0;font-family:Arial,sans-serif;color:#222;font-size:18px;line-height:1.5">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #E6DCCB;border-radius:12px;padding:24px;text-align:center">
<p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#0F6B5C">CareOS</p><p style="margin:0">${en}</p><p style="margin:0 0 16px">${hi}</p>${form}</div></body></html>`);

const personOf = async ({ u, t }) =>
  typeof u === "string" && mongoose.isValidObjectId(u) && typeof t === "string" && isOffToken(u, t) ? User.findById(u).select("_id") : null;

const badLink = (res) =>
  page(res, 400, "This link does not work. You can turn the email off in CareOS: Notifications.", "यह लिंक काम नहीं कर रहा। आप CareOS में नोटिफ़िकेशन में जाकर ईमेल बंद कर सकते हैं।");

/** GET /api/auth/weekly-email/off — only asks: mail programs open links by themselves to check them. */
const askWeeklyOff = async (req, res, next) => {
  try {
    if (!(await personOf(req.query))) return badLink(res);
    const button =
      '<form method="post"><button style="min-height:48px;padding:12px 24px;background:#0F6B5C;color:#fff;border:0;border-radius:12px;font-size:18px;font-weight:bold">Stop / बंद करें</button></form>';
    return page(res, 200, "Stop the weekly email from CareOS?", "CareOS का हर हफ़्ते का ईमेल बंद करें?", button);
  } catch (error) {
    return next(error);
  }
};

/** POST — the button above, and the "Unsubscribe" button of mail programs. */
const turnWeeklyOff = async (req, res, next) => {
  try {
    const user = await personOf(req.query);
    if (!user) return badLink(res);
    await User.updateOne({ _id: user._id }, { $set: { weeklyEmail: false } });
    return page(res, 200, "Done. You will not get the weekly email any more.", "हो गया। अब आपको हर हफ़्ते का ईमेल नहीं आएगा।");
  } catch (error) {
    return next(error);
  }
};

module.exports = { askWeeklyOff, turnWeeklyOff };

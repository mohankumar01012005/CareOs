const mongoose = require("mongoose");

/**
 * Somebody just logged in at Google and is on the way back to the app or website. The link back carries the
 * ticket (only its hash is stored); it is worth nothing without the secret of the phone that started.
 * Works more than once until it ends, because a weak network can lose the answer.
 */
const googleTicketSchema = new mongoose.Schema({
  ticketHash: { type: String, required: true, unique: true },
  secretHash: { type: String, required: true },
  googleId: { type: String, required: true },
  email: { type: String, required: true },
  name: { type: String, default: "" },
  // Wrong passwords while connecting an existing account
  attempts: { type: Number, default: 0 },
  // MongoDB removes the record after this.
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

module.exports = mongoose.model("GoogleTicket", googleTicketSchema);

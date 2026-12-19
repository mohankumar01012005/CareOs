const crypto = require("crypto");

const DAY_MS = 24 * 60 * 60 * 1000;

/** "004217" */
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, "0");

/**
 * Reserve the right to send one code: at most one per `waitMs` and `perDay` a day for each owner.
 * The update is atomic, so two requests at once send only one message. Returns false when not allowed.
 * @param owner - which record, e.g. { userId } or { phone } (a unique field of Model)
 */
const claimSend = async (Model, owner, codeHash, { minutes, waitMs, perDay }) => {
  const now = new Date();
  // The database removes old records with a delay, so clear a finished window here.
  await Model.deleteOne({ ...owner, windowEndsAt: { $lte: now } });
  try {
    await Model.updateOne(
      owner,
      { $setOnInsert: { windowEndsAt: new Date(now.getTime() + DAY_MS) } },
      { upsert: true }
    );
  } catch (error) {
    // Another request created the record at the same moment: carry on with that one.
    if (error.code !== 11000) throw error;
  }

  const claimed = await Model.findOneAndUpdate(
    {
      ...owner,
      sentCount: { $lt: perDay },
      $or: [{ lastSentAt: null }, { lastSentAt: { $lte: new Date(now.getTime() - waitMs) } }],
    },
    {
      $set: {
        codeHash,
        codeExpiresAt: new Date(now.getTime() + minutes * 60 * 1000),
        attempts: 0,
        lastSentAt: now,
      },
      $inc: { sentCount: 1 },
    }
  );
  return Boolean(claimed);
};

/** Nothing arrived: let the person try again right away. The daily count stays. */
const releaseSend = (Model, owner, codeHash) =>
  Model.updateOne({ ...owner, codeHash }, { $set: { codeHash: null, lastSentAt: null } });

/** Check a typed code. Returns the record to pass to useUp(), or null (wrong, expired, used, too many tries). */
const checkCode = async (Model, owner, givenHash, maxAttempts) => {
  // Count the guess before checking it, so many guesses at once cannot pass the limit.
  const record = await Model.findOneAndUpdate(
    {
      ...owner,
      codeHash: { $ne: null },
      codeExpiresAt: { $gt: new Date() },
      attempts: { $lt: maxAttempts },
    },
    { $inc: { attempts: 1 } }
  );
  if (!record) return null;
  return crypto.timingSafeEqual(Buffer.from(givenHash, "hex"), Buffer.from(record.codeHash, "hex")) ? record : null;
};

/** Use up a correct code. Only one request can do this. */
const useUp = async (Model, record) => {
  const used = await Model.updateOne({ _id: record._id, codeHash: record.codeHash }, { $set: { codeHash: null } });
  return used.modifiedCount === 1;
};

module.exports = { newCode, claimSend, releaseSend, checkCode, useUp };

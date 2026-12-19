const { body } = require("express-validator");

/**
 * Entries made on a phone without internet and sent later.
 *
 * The phone makes the `id` (24 hex characters) and sends the same one every time it tries, so an entry
 * whose reply was lost is not saved twice. The time fields say when it really happened.
 */

const isoTime = (field) =>
  body(field)
    .optional({ nullable: true })
    .isISO8601()
    .withMessage(`${field} must be a valid ISO 8601 date`);

const phoneEntryRules = (...timeFields) => [
  body("id")
    .optional()
    .isString()
    .matches(/^[0-9a-f]{24}$/)
    .withMessage("id must be 24 hexadecimal characters"),
  ...timeFields.map(isoTime),
];

/** The time sent by the phone; now if it sent none, or if its clock is ahead. */
const timeFromPhone = (value) => {
  const time = value ? new Date(value) : null;
  return time && time.getTime() < Date.now() ? time : new Date();
};

/** Saves `fields`. If this person already sent the entry, returns the saved one with `isNew: false`. */
const createOnce = async (Model, id, fields, ownerField) => {
  try {
    return { doc: await Model.create(id ? { _id: id, ...fields } : fields), isNew: true };
  } catch (error) {
    if (!id || error.code !== 11000) throw error;
    const doc = await Model.findOne({
      _id: id,
      careCircle: fields.careCircle,
      [ownerField]: fields[ownerField],
    });
    if (!doc) throw error;
    return { doc, isNew: false };
  }
};

module.exports = { phoneEntryRules, timeFromPhone, createOnce };

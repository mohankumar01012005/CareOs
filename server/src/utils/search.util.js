/** What people type is searched as plain text: "(" or "." must not act as a pattern (or break the search). */
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const contains = (text) => ({ $regex: escapeRegex(text), $options: "i" });

/** Filter: every word must be found in at least one of the fields, in any order. */
const everyWordIn = (text, fields) => ({
  $and: String(text)
    .trim()
    .split(/\s+/)
    .slice(0, 8)
    .map((word) => ({ $or: fields.map((field) => ({ [field]: contains(word) })) })),
});

module.exports = { contains, everyWordIn };

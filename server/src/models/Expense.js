const mongoose = require("mongoose");

/** EXPENSE: something bought for the patient. PAYMENT: one person gave money back to another. */
const EXPENSE_KINDS = ["EXPENSE", "PAYMENT"];
const EXPENSE_CATEGORIES = ["MEDICINES", "TESTS", "DOCTOR", "HELPER", "TRAVEL", "OTHER"];
/** 1 crore rupees, in paise. */
const MAX_AMOUNT = 1_000_000_000;

const expenseSchema = new mongoose.Schema(
  {
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
    kind: { type: String, enum: EXPENSE_KINDS, default: "EXPENSE" },
    // In paise, so adding up never makes rounding mistakes
    amount: { type: Number, required: true, min: 1, max: MAX_AMOUNT, validate: Number.isInteger },
    category: { type: String, enum: [...EXPENSE_CATEGORIES, null], default: null },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // The people who carry the cost. Only the payer = not shared. For a PAYMENT: only the person who got the money.
    splitBetween: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }], required: true },
    // Own parts (70 / 30): exact amounts, together `amount`. Null = equal parts.
    customShares: {
      type: [{ user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, amount: Number, _id: false }],
      default: null,
    },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    note: { type: String, trim: true, maxlength: 200, default: null },
    // Photo of the bill, in the private bucket. `id` is new for each photo.
    bill: { type: { id: String, s3Key: String, s3Bucket: String, mimeType: String, _id: false }, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // +1 for each edit, so two people cannot overwrite each other (see claimEdit)
    editVersion: { type: Number, default: 0 },
  },
  { timestamps: true }
);

expenseSchema.index({ careCircle: 1, date: -1 });

module.exports = mongoose.model("Expense", expenseSchema);
Object.assign(module.exports, { EXPENSE_KINDS, EXPENSE_CATEGORIES, MAX_AMOUNT });

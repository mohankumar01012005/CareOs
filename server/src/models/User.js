const mongoose = require("mongoose");

/**
 * CareOS Application Roles Overview:
 * In CareOS, user identity is decoupled from care circle roles.
 * A single user identity can belong to multiple Care Circles with different circle-specific roles:
 * 1. Main Caretaker (Circle creator/admin)
 * 2. Sub Caretaker (Co-admin/secondary caregiver)
 * 3. Family Member (Relative/viewer/contributor)
 * 4. Care Receiver (Patient/elder - may or may not have a login account)
 * 5. Paid Doctor (Clinical provider)
 * 6. Paid Caretaker (Shift nurse/attendant)
 *
 * This User model represents the base identity/authentication record.
 * Care Circle memberships, roles, and granular permissions are managed in circle membership schemas.
 */

// Accounts made with a phone number (and some made with Facebook) have no email. The email index is unique, so they get a made-up one
// that is never shown or written to.
const PLACEHOLDER_DOMAIN = "@phone.careos.invalid";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [2, "Name must be at least 2 characters"],
      maxlength: [100, "Name cannot exceed 100 characters"],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, "Please provide a valid email address"],
      index: true,
    },
    phone: {
      type: String,
      trim: true,
      default: null,
    },
    // Verified by SMS code; the person can log in with it. (`phone` is only contact information.)
    loginPhone: {
      type: String,
    },
    // Google's fixed number for this person, once they logged in with Google. Never shown.
    googleId: {
      type: String,
    },
    // The same for Facebook. The number is only valid for our own Facebook app.
    facebookId: {
      type: String,
    },
    // Text me (on loginPhone) when a medicine stays unmarked. Off until the person turns it on.
    smsReminders: {
      type: Boolean,
      default: false,
    },
    // Sunday's email with the numbers of the week. Off until the person turns it on.
    weeklyEmail: {
      type: Boolean,
      default: false,
    },
    // False = made with a phone number, Google or Facebook, so nobody knows a password.
    hasPassword: {
      type: Boolean,
      default: true,
    },
    passwordHash: {
      type: String,
      required: [true, "Password hash is required"],
      select: false, // Prevents accidental leak in queries unless explicitly selected
    },
    // Set by a password reset. Access tokens issued before this moment stop working.
    passwordChangedAt: {
      type: Date,
      default: null,
    },
    profilePhoto: {
      type: String,
      default: null,
    },
    accountStatus: {
      type: String,
      enum: ["active", "suspended", "pending", "deleted"],
      default: "active",
    },
    // Which Terms & Privacy version the person agreed to when signing up, and when. Null for older apps and accounts.
    termsVersion: {
      type: String,
      default: null,
    },
    termsAcceptedAt: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    // Last time the app or website was open (kept to a few minutes). Shown to the people in the same families.
    lastActiveAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(doc, ret) {
        ret.id = ret._id;
        if (ret.email?.endsWith(PLACEHOLDER_DOMAIN)) ret.email = null;
        delete ret._id;
        delete ret.__v;
        ret.googleLogin = Boolean(ret.googleId);
        delete ret.googleId;
        ret.facebookLogin = Boolean(ret.facebookId);
        delete ret.facebookId;
        delete ret.passwordHash;
        delete ret.passwordChangedAt;
        return ret;
      },
    },
  }
);

userSchema.index({ loginPhone: 1 }, { unique: true, partialFilterExpression: { loginPhone: { $type: "string" } } });

userSchema.index({ googleId: 1 }, { unique: true, partialFilterExpression: { googleId: { $type: "string" } } });

userSchema.index({ facebookId: 1 }, { unique: true, partialFilterExpression: { facebookId: { $type: "string" } } });

userSchema.statics.placeholderEmail = (id) => `${id}${PLACEHOLDER_DOMAIN}`;

module.exports = mongoose.model("User", userSchema);

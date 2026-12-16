const mongoose = require("mongoose");

// One shared connection per process. On Vercel each warm function instance
// reuses it across requests; a failed attempt is cleared so the next request
// retries instead of failing forever.
let connecting = null;

function connectDB() {
  if (mongoose.connection.readyState === 1) return Promise.resolve();
  if (!process.env.MONGO_URI) {
    return Promise.reject(new Error("MONGO_URI is not defined in environment variables."));
  }
  if (!connecting) {
    connecting = mongoose
      .connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 })
      .catch((error) => {
        connecting = null;
        throw error;
      });
  }
  return connecting;
}

module.exports = { connectDB };

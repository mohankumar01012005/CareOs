// Vercel serverless entry: every request is rewritten here (see vercel.json).
// Make sure the database is connected, then hand the request to Express.
const app = require("../server");
const { connectDB } = require("../src/config/db");

module.exports = async (req, res) => {
  try {
    await connectDB();
  } catch (error) {
    console.error("MongoDB connection failed:", error.message);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        success: false,
        code: "DATABASE_UNAVAILABLE",
        message: "Service temporarily unavailable. Please try again.",
      })
    );
    return;
  }
  return app(req, res);
};

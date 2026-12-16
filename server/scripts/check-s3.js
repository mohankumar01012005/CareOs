/**
 * Checks the document storage settings in server/.env with a small test file:
 * upload → open through a signed link → confirm it is private → delete → confirm it is gone.
 * Run from the server folder: node scripts/check-s3.js   (never prints any keys)
 */
require("dotenv").config({ path: require("path").join(__dirname, "../.env"), quiet: true });

const {
  S3_DOCUMENT_BUCKET,
  AWS_REGION,
  uploadFileToS3,
  getPresignedDownloadUrl,
  deleteFileFromS3,
} = require("../src/utils/s3.util");

const HINTS = {
  STORAGE_NOT_CONFIGURED: "Set S3_DOCUMENT_BUCKET in server/.env.",
  CredentialsProviderError: "Set S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY in server/.env.",
  InvalidAccessKeyId: "S3_ACCESS_KEY_ID is wrong or was deleted.",
  SignatureDoesNotMatch: "S3_SECRET_ACCESS_KEY is wrong. Copy it again without spaces.",
  NoSuchBucket: "The bucket name is wrong.",
  PermanentRedirect: "The bucket is in another region. Fix AWS_REGION.",
  AccessDenied: "The IAM user's policy does not allow this on the bucket.",
};

(async () => {
  if (process.env.USE_MOCK_S3 === "true") {
    throw new Error("USE_MOCK_S3 is true, so nothing real would be tested. Set it to false.");
  }
  const key = `setup-check/${Date.now()}.txt`;
  const text = "CareOS storage check";

  const uploaded = await uploadFileToS3({ key, buffer: Buffer.from(text), contentType: "text/plain" });
  console.log(`OK  upload to ${S3_DOCUMENT_BUCKET} (${AWS_REGION}), encryption ${uploaded.serverSideEncryption}`);

  let downloadUrl;
  try {
    ({ downloadUrl } = await getPresignedDownloadUrl({ key, contentType: "text/plain" }));
    const signed = await fetch(downloadUrl);
    if (!signed.ok || (await signed.text()) !== text) {
      throw new Error(`Signed link did not open the file (HTTP ${signed.status}).`);
    }
    console.log("OK  open with a signed link, content matches");

    const open = await fetch(downloadUrl.split("?")[0]);
    if (open.ok) throw new Error("The file is PUBLIC. Turn on 'Block all public access' for the bucket.");
    console.log("OK  file is private without a signed link");
  } finally {
    await deleteFileFromS3({ key });
    console.log("OK  delete");
  }

  if ((await fetch(downloadUrl)).ok) throw new Error(`The test file is still there after delete: ${key}`);
  console.log("OK  test file is gone");
  console.log("\nDocument storage is ready.");
})().catch((error) => {
  console.error(`FAILED  ${error.message}`);
  const hint = HINTS[error.code] || HINTS[error.name];
  if (hint) console.error(`Fix: ${hint}`);
  process.exitCode = 1;
});

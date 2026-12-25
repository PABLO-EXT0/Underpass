// Writes latest.json for the signed APK and AppImage. Both apps read it, and so
// does Orbit, which knows the format as a Tauri feed with an Android entry.
// Reads VERSION, VERSION_CODE, CERT_SHA256, REPO and NOTES from the environment.
// Usage: node .github/scripts/make-feed.mjs <signed.apk> <signed.AppImage> <output file>
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [apk, appimage, out] = process.argv.slice(2);
const env = (name) => {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`${name} is empty`);
  return value.trim();
};
const version = env("VERSION");
const versionCode = Number(env("VERSION_CODE"));
if (!Number.isSafeInteger(versionCode) || versionCode < 1) throw new Error("VERSION_CODE is not a number");
const entry = (file) => {
  const signature = fs.readFileSync(`${file}.sig`, "utf8").trim();
  if (!signature) throw new Error(`The signature of ${file} is empty`);
  return {
    url: `https://github.com/${env("REPO")}/releases/download/v${version}/${path.basename(file)}`,
    signature,
    sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
  };
};

const feed = {
  version,
  versionCode,
  notes: process.env.NOTES ?? "",
  pub_date: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
  certSha256: env("CERT_SHA256"),
  platforms: {
    "android-aarch64": entry(apk),
    "linux-x86_64": entry(appimage),
  },
};
fs.writeFileSync(out, JSON.stringify(feed, null, 2) + "\n");

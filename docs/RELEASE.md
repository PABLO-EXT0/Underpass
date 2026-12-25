# Releasing

1. Raise `versionCode` and `versionName` in `app/build.gradle.kts`. Android and
   Linux share the number and are released together.
2. Merge into `main`. The release workflow builds, signs, creates the release
   `v<version>` and writes `latest.json` to the `feed` branch. A push that does
   not raise `versionCode` publishes nothing. No approval step: the owner chose that.

Whoever can write to `main` can therefore publish, and can change what the
signing job does.

- Environment `release`: branch `main` only. It holds the signing secrets and
  `FEED_DEPLOY_KEY`.
- The `feed` branch is locked by a ruleset that only deploy keys may bypass.
  Never create it by hand, and never add a second write deploy key.
- Keep a copy of the Android keystore. Without it installed copies can't update.

If a run fails after the release was created but before the feed was pushed,
delete that release and its tag, then run the workflow again.

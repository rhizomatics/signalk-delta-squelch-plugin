# signalk-delta-squelch-plugin Development

## Release

Releases go to npm through [.github/workflows/release.yml](.github/workflows/release.yml), using npm
trusted publishing (OIDC, with provenance). No npm token exists. The workflow **stages** each
version and it goes live when you approve it (`policies/signalk-alignment.md` in `rhizomatics/hq`).

1. Set the version in `package.json` and finish its section in `CHANGELOG.md`:

   ```bash
   npm version <VERSION> --no-git-tag-version
   ```

2. Commit and push, then wait for the SignalK Plugin CI workflow to pass on GitHub.

3. Check what the package will contain:

   ```bash
   npm pack --dry-run
   ```

4. Push the version tag. It must be `v` + the `package.json` version, or the workflow fails:

   ```bash
   git tag v<VERSION>
   git push origin v<VERSION>
   ```

   The workflow creates the GitHub release, with the version's `CHANGELOG.md` section as its notes, then
   stages the package on npm. Don't create the GitHub release yourself: published releases are immutable,
   so the workflow stops before npm and that version can't be released again.

5. Approve the staged version: npmjs.com → package → **Staged Packages**, or
   `npm stage approve <stage-id>` (both need 2FA).

6. Move the `latest` git tag (version tags never move):

   ```bash
   git fetch --tags
   git tag -f latest v<VERSION>
   git push -f origin latest
   ```

### Pre-releases

The npm dist-tag comes from the version tag: one containing `alpha`, `beta` or `rc` publishes under
that dist-tag; any other version with a suffix goes to `next`. npm refuses a
prerelease version such as `1.4.0-beta.1` without an explicit dist-tag, so use one of the first three:

```bash
git tag v1.4.0-beta.1
git push origin v1.4.0-beta.1
```

### One-off setup

- npmjs.com → package **Settings** → **Trusted Publisher** → GitHub Actions: org `rhizomatics`, repo
  `signalk-delta-squelch-plugin`, workflow `release.yml`, environment `npm`, allowed action **stage publish**
  only. A trusted publisher that publishes nothing within 2 days expires.
- Under **Publishing access**, choose "Require two-factor authentication and disallow tokens".
- GitHub repo → **Settings** → **Environments** → create `npm`.

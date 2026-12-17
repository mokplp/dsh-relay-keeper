/**
 * Credential-record addressing for site inference keys.
 *
 * dsh's credentialKey(scope, segment) requires every segment to match
 * /^[a-z][a-z0-9-]*$/ — it must start with a letter. Site ids are
 * randomUUID()s, and a UUID starting with a digit (e.g. "1c4cb890-…")
 * fails that grammar, which made keys for such sites unsavable.
 *
 * New records therefore live under a prefixed segment, `site-<uuid>`,
 * which always satisfies the grammar. Records written by 0.1.0 used
 * the raw site id as the segment; that only ever succeeded when the
 * UUID started with a letter, so reads/deletes also check the legacy
 * raw-id segment when it is grammar-valid.
 */

export const CREDENTIAL_SEGMENT_RE = /^[a-z][a-z0-9-]*$/

/** Grammar-valid segment for a site's key record (write address). */
export function credentialSegment(siteId) {
  const clean = String(siteId ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `site-${clean || 'unknown'}`
}

/** Pre-0.1.1 raw-id segment, only when it was ever writable. */
export function legacyCredentialSegment(siteId) {
  return typeof siteId === 'string' && CREDENTIAL_SEGMENT_RE.test(siteId)
    ? siteId
    : undefined
}

/** All segments a site's record may live under, newest first. */
export function credentialSegments(siteId) {
  const segments = [credentialSegment(siteId)]
  const legacy = legacyCredentialSegment(siteId)
  if (legacy && !segments.includes(legacy)) segments.push(legacy)
  return segments
}

/**
 * Account credential segment (`acct-<siteId>`): system access token /
 * session / refresh token, stored separately from the inference key so
 * the two never mix. Value is a JSON string describing the credential
 * kind; it never leaves the host process.
 */
export function accountCredentialSegment(siteId) {
  const clean = String(siteId ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `acct-${clean || 'unknown'}`
}

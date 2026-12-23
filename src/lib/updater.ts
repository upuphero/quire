export const GITHUB_RELEASES_API =
  "https://api.github.com/repos/upuphero/quire/releases/latest";
export const GITHUB_RELEASES_FALLBACK_URL =
  "https://github.com/upuphero/quire/releases";

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  releaseName: string;
  publishedAt: string | null;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

/**
 * Compare two semver strings (with optional leading `v`).
 * Returns > 0 if `a > b`, < 0 if `a < b`, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;

  // Stable release > prerelease of the same core version
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  return pa.prerelease.localeCompare(pb.prerelease, undefined, { numeric: true });
}

interface GitHubLatestReleaseResponse {
  tag_name?: string;
  name?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
}

/**
 * Silently query the public GitHub Releases latest endpoint.
 * Never throws on offline/network errors; returns null if unreachable.
 */
export async function checkForGitHubUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch
): Promise<UpdateCheckResult | null> {
  try {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await fetchImpl(GITHUB_RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      });
    } finally {
      globalThis.clearTimeout(timer);
    }

    if (!response.ok) return null;
    const data = (await response.json()) as GitHubLatestReleaseResponse;
    if (!data.tag_name || data.draft) return null;

    const latestVersion = data.tag_name.replace(/^v/i, "");
    const cleanCurrent = currentVersion.replace(/^v/i, "");
    const releaseUrl =
      typeof data.html_url === "string" &&
      data.html_url.startsWith(GITHUB_RELEASES_FALLBACK_URL)
        ? data.html_url
        : `${GITHUB_RELEASES_FALLBACK_URL}/tag/${data.tag_name}`;

    return {
      hasUpdate: compareSemver(latestVersion, cleanCurrent) > 0,
      currentVersion: cleanCurrent,
      latestVersion,
      releaseUrl,
      releaseName: data.name || data.tag_name,
      publishedAt: data.published_at ?? null,
    };
  } catch {
    return null;
  }
}

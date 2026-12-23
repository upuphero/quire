import { describe, expect, it } from "vitest";
import { checkForGitHubUpdate, compareSemver } from "@/lib/updater";

describe("lightweight GitHub release update checker", () => {
  it("compares semantic versions accurately with optional v prefix and prereleases", () => {
    expect(compareSemver("v0.2.0", "0.1.0")).toBeGreaterThan(0);
    expect(compareSemver("0.1.1", "v0.1.0")).toBeGreaterThan(0);
    expect(compareSemver("1.0.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareSemver("0.1.0", "v0.1.0")).toBe(0);
    expect(compareSemver("0.1.0", "0.1.0-beta.1")).toBeGreaterThan(0);
    expect(compareSemver("0.1.0-beta.2", "0.1.0-beta.1")).toBeGreaterThan(0);
    expect(compareSemver("0.1.0", "0.2.0")).toBeLessThan(0);
  });

  it("detects newer GitHub release and sanitizes release URL", async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          tag_name: "v0.2.0",
          name: "Quire v0.2.0",
          html_url: "https://github.com/upuphero/quire/releases/tag/v0.2.0",
          published_at: "2026-12-24T00:00:00Z",
          draft: false,
        }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const result = await checkForGitHubUpdate("0.1.0", mockFetch);
    expect(result).not.toBeNull();
    expect(result?.hasUpdate).toBe(true);
    expect(result?.latestVersion).toBe("0.2.0");
    expect(result?.releaseUrl).toBe(
      "https://github.com/upuphero/quire/releases/tag/v0.2.0"
    );

    const upToDate = await checkForGitHubUpdate("0.2.0", mockFetch);
    expect(upToDate?.hasUpdate).toBe(false);
  });

  it("fails silently (returns null) when offline or GitHub API returns error", async () => {
    const offlineFetch = (async () => {
      throw new Error("Network unreachable");
    }) as unknown as typeof fetch;

    expect(await checkForGitHubUpdate("0.1.0", offlineFetch)).toBeNull();
  });
});

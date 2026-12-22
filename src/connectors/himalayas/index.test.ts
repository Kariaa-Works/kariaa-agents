import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { describeConnectorConformance, fixtureFetch, jsonResponse, testContext, type RecordedCall } from "../../core/conformance.js";
import { HIMALAYAS_API, himalayas, rowToJob } from "./index.js";

const load = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as unknown;
const searchFixture = load("search.json");
const jobFixture = load("job.json");

function api(calls: RecordedCall[] = []) {
  return fixtureFetch((url, init) => {
    calls.push({ url, init });
    if (url.startsWith(`${HIMALAYAS_API}/search?`) || url.startsWith(`${HIMALAYAS_API}?`)) return searchFixture;
    if (url === `${HIMALAYAS_API}/companies/specterops/jobs/offensive-security-consultant`) return jobFixture;
    if (url.startsWith(`${HIMALAYAS_API}/companies/`)) return jsonResponse({ error: "Not found" }, 404);
    return jsonResponse("?", 500);
  });
}

describeConnectorConformance(himalayas, { search: {}, fetch: api(), minResults: 3 });

describe("himalayas", () => {
  it("maps browse results with annual and hourly salaries, company org, tags and source credit", async () => {
    const calls: RecordedCall[] = [];
    const { jobs, more } = await himalayas.search!({}, testContext({ fetch: api(calls) }));
    expect(calls[0]?.url).toBe(`${HIMALAYAS_API}?limit=20`);
    expect(more).toBe(true);
    expect(jobs).toHaveLength(3);

    expect(jobs[0]).toMatchObject({
      id: "asana/enterprise-account-executive-vertical-markets",
      kind: "listing",
      title: "Enterprise Account Executive, Vertical Markets",
      org: "Asana",
      location: { text: "United States", country: "United States", remote: true },
      pay: {
        min: 145500,
        max: 165000,
        currency: "USD",
        period: "year",
        text: "145,500–165,000 USD/year",
      },
      url: "https://himalayas.app/companies/asana/jobs/enterprise-account-executive-vertical-markets",
    });
    expect(jobs[0]!.tags).toContain("source:himalayas");
    expect(jobs[0]!.summary).not.toContain("<p>");

    expect(jobs[1]).toMatchObject({
      id: "ferguson-com/market-cost-pricing-coordinator",
      org: "Ferguson",
      pay: {
        min: 15,
        max: 23.79,
        currency: "USD",
        period: "hour",
        text: "15–23.79 USD/hour",
      },
    });
  });

  it("uses /jobs/api/search when query words are given and passes optional bearer key", async () => {
    const calls: RecordedCall[] = [];
    const ctx = testContext({
      fetch: api(calls),
      credentials: { HIMALAYAS_API_KEY: "test-dev-token" },
    });
    const { jobs } = await himalayas.search!({ query: "Security", limit: 2 }, ctx);
    expect(calls[0]?.url).toBe(`${HIMALAYAS_API}/search?limit=20&q=Security`);
    const headers = calls[0]?.init?.headers as Record<string, string> | undefined;
    expect(headers?.authorization).toBe("Bearer test-dev-token");
    expect(jobs.map((j) => j.id)).toEqual(["specterops/offensive-security-consultant"]);
  });

  it("follows cursor pagination when browsing beyond the first page", async () => {
    const urls: string[] = [];
    const fetch = fixtureFetch((url) => {
      urls.push(url);
      const cursor = new URL(url).searchParams.get("cursor");
      if (!cursor) {
        return {
          totalCount: 2,
          nextCursor: "cursor-page-2",
          jobs: [
            {
              guid: "https://himalayas.app/companies/acme/jobs/role-one",
              title: "Role One",
              companyName: "Acme",
              locationRestrictions: [],
            },
          ],
        };
      }
      return {
        totalCount: 2,
        nextCursor: null,
        jobs: [
          {
            guid: "https://himalayas.app/companies/acme/jobs/role-two",
            title: "Role Two",
            companyName: "Acme",
            locationRestrictions: [],
          },
        ],
      };
    });
    const { jobs, more } = await himalayas.search!({ limit: 2 }, testContext({ fetch }));
    expect(urls).toEqual([`${HIMALAYAS_API}?limit=20`, `${HIMALAYAS_API}?limit=20&cursor=cursor-page-2`]);
    expect(jobs.map((j) => j.id)).toEqual(["acme/role-one", "acme/role-two"]);
    expect(jobs[0]?.location).toEqual({ text: "Worldwide", remote: true });
    expect(more).toBe(false);
  });

  it("reads one job by company/slug, answers not_found on 404, and returns null on malformed ids", async () => {
    const ctx = testContext({ fetch: api() });
    const job = await himalayas.get!("specterops/offensive-security-consultant", ctx);
    expect(job).toMatchObject({
      id: "specterops/offensive-security-consultant",
      title: "Offensive Security Consultant",
      org: "SpecterOps",
      pay: { min: 120000, max: 150000, currency: "USD", period: "year" },
    });
    await expect(himalayas.get!("specterops/missing-role", ctx)).rejects.toMatchObject({ code: "not_found" });
    expect(await himalayas.get!("not-a-company-job-pair", ctx)).toBeNull();
  });

  it("turns a rejected optional developer key into auth_required", async () => {
    const fetch = fixtureFetch(() => jsonResponse({ message: "Invalid API key" }, 401));
    const ctx = testContext({ fetch, credentials: { HIMALAYAS_API_KEY: "bad" } });
    await expect(himalayas.search!({}, ctx)).rejects.toMatchObject({ code: "auth_required" });
    expect(rowToJob({ title: "Missing guid" })).toBeNull();
  });
});

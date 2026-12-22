/**
 * Himalayas: worldwide remote job listings with structured salary ranges,
 * seniority, timezone/country restrictions and single-job reads through the
 * documented public JSON endpoints at himalayas.app/jobs/api.
 */
import { defineConnector, type ConnectorContext } from "../../core/connector.js";
import { ProtocolError } from "../../core/errors.js";
import { fetchJson } from "../../core/http.js";
import { applyFilters, iso, num, str, strings } from "../../core/jsonBoard.js";
import { stripHtml } from "../../core/text.js";
import type { NativeJob, Pay } from "../../core/types.js";

export const HIMALAYAS_API = "https://himalayas.app/jobs/api";
const ID = "himalayas";
const LABEL = "Himalayas";
const PAGE_SIZE = 20;
const MAX_PAGES = 3;
const COMPANY_JOB = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/iu;
const GUID_PATH = /\/companies\/([a-z0-9][a-z0-9-]*)\/jobs\/([a-z0-9][a-z0-9-]*)\/?(?:\?.*)?$/iu;

const AUTH_HELP =
  "Optional free developer key at https://himalayas.app/signup/developer for higher rate limits; browsing and search work without one.";

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | undefined => (value && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : undefined);

const fmt = (n: number) =>
  Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function periodOf(raw: string | undefined): Pay["period"] {
  const s = raw?.trim().toLowerCase();
  if (!s) return undefined;
  if (s === "annual" || s === "yearly" || s === "year") return "year";
  if (s === "monthly" || s === "month") return "month";
  if (s === "weekly" || s === "week") return "week";
  if (s === "daily" || s === "day") return "day";
  if (s === "hourly" || s === "hour") return "hour";
  return undefined;
}

function timestampIso(value: unknown): string | undefined {
  const n = num(value);
  if (n !== undefined && n > 0) {
    const ms = n < 1e12 ? n * 1000 : n;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return iso(value);
}

function idOf(row: Rec): string | undefined {
  const guid = str(row.guid);
  if (guid) {
    const m = GUID_PATH.exec(guid);
    if (m?.[1] && m[2]) return `${m[1].toLowerCase()}/${m[2].toLowerCase()}`;
  }
  const appLink = str(row.applicationLink);
  if (appLink) {
    const m = GUID_PATH.exec(appLink);
    if (m?.[1] && m[2]) return `${m[1].toLowerCase()}/${m[2].toLowerCase()}`;
  }
  return undefined;
}

function payOf(row: Rec): Pay | undefined {
  const min = num(row.minSalary);
  const max = num(row.maxSalary);
  const hasMin = min !== undefined && min > 0;
  const hasMax = max !== undefined && max > 0;
  if (!hasMin && !hasMax) return undefined;
  const currency = str(row.currency)?.toUpperCase();
  const period = periodOf(str(row.salaryPeriod));
  const range =
    hasMin && hasMax ? (min === max ? fmt(min) : `${fmt(min)}–${fmt(max)}`) : hasMin ? `from ${fmt(min)}` : `up to ${fmt(max!)}`;
  const unitSuffix = period ? `/${period}` : "";
  return {
    ...(hasMin ? { min } : {}),
    ...(hasMax ? { max } : {}),
    ...(currency ? { currency } : {}),
    ...(period ? { period } : {}),
    text: `${range}${currency ? ` ${currency}` : ""}${unitSuffix}`,
  };
}

function locationOf(row: Rec): NonNullable<NativeJob["location"]> {
  const places = strings(row.locationRestrictions);
  if (places.length === 0) return { text: "Worldwide", remote: true };
  if (places.length === 1) return { text: places[0]!, country: places[0]!, remote: true };
  return { text: places.join(", "), remote: true };
}

function tagsOf(row: Rec): string[] {
  const raw = [
    str(row.employmentType),
    ...strings(row.seniority),
    ...strings(row.parentCategories),
    ...strings(row.categories).slice(0, 5),
  ].filter((t): t is string => Boolean(t));
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const item of raw) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return [...deduped.slice(0, 8), "source:himalayas"];
}

/** Maps one Himalayas API job object into a NativeJob. */
export function rowToJob(row: Rec): NativeJob | null {
  const id = idOf(row);
  const title = str(row.title);
  if (!id || !title) return null;
  const org = str(row.companyName);
  const excerpt = str(row.excerpt);
  const htmlDesc = str(row.description);
  const summarySource = excerpt ?? htmlDesc;
  const descSource = htmlDesc ?? excerpt;
  const pay = payOf(row);
  const postedAt = timestampIso(row.pubDate);
  const expiresAt = timestampIso(row.expiryDate);
  const canonicalUrl = `https://himalayas.app/companies/${id.replace("/", "/jobs/")}`;
  const url = str(row.guid) ?? str(row.applicationLink) ?? canonicalUrl;
  const timezones = Array.isArray(row.timezoneRestrictions)
    ? row.timezoneRestrictions.map(num).filter((n): n is number => n !== undefined)
    : [];

  return {
    id,
    kind: "listing",
    title,
    ...(org ? { org } : {}),
    location: locationOf(row),
    ...(pay ? { pay } : {}),
    ...(summarySource ? { summary: stripHtml(summarySource, 300) } : {}),
    ...(descSource ? { description: stripHtml(descSource, 6000) } : {}),
    url,
    ...(postedAt ? { posted_at: postedAt } : {}),
    ...(expiresAt ? { expires_at: expiresAt } : {}),
    tags: tagsOf(row),
    apply_hint: `Apply on Himalayas at ${str(row.applicationLink) ?? canonicalUrl}.`,
    raw: {
      company_slug: str(row.companySlug) ?? id.split("/")[0] ?? null,
      employment_type: str(row.employmentType) ?? null,
      timezone_restrictions: timezones,
      application_link: str(row.applicationLink) ?? null,
    },
  };
}

function authHeaders(ctx: ConnectorContext): Record<string, string> | undefined {
  const token = ctx.credentials.HIMALAYAS_API_KEY?.trim();
  return token ? { authorization: `Bearer ${token}` } : undefined;
}

export const himalayas = defineConnector({
  id: ID,
  name: LABEL,
  description:
    "Remote jobs worldwide from Himalayas, with structured salary ranges, seniority, location/timezone rules and single-job reads. Find and read; applications open on himalayas.app.",
  homepage: "https://himalayas.app",
  kinds: ["listing"],
  category: "job",
  payoutRails: ["employer"],
  auth: {
    type: "api_key",
    env: ["HIMALAYAS_API_KEY"],
    help: AUTH_HELP,
    required: false,
  },

  async search(query, ctx) {
    const limit = Math.max(1, query.limit ?? 20);
    const q = query.query?.trim();
    const headers = authHeaders(ctx);
    const collected: NativeJob[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    let more = false;

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const url = new URL(q ? `${HIMALAYAS_API}/search` : HIMALAYAS_API);
      url.searchParams.set("limit", String(PAGE_SIZE));
      if (q) {
        url.searchParams.set("q", q);
        if (page > 1) url.searchParams.set("page", String(page));
      } else if (cursor) {
        url.searchParams.set("cursor", cursor);
      }

      const body = await fetchJson<Rec>(ctx, url, {
        label: `${LABEL} jobs`,
        connector: ID,
        headers,
        authHelp: AUTH_HELP,
      });
      if (!Array.isArray(body.jobs)) {
        throw new ProtocolError("upstream_error", "Himalayas answered the job list in an unexpected shape.", { connector: ID });
      }

      const batch = body.jobs
        .map(rec)
        .filter((r): r is Rec => Boolean(r))
        .map(rowToJob)
        .filter((j): j is NativeJob => j !== null);
      const filteredBatch = applyFilters(batch, query, { remote: true });
      for (const job of filteredBatch) {
        if (seen.has(job.id)) continue;
        seen.add(job.id);
        collected.push(job);
      }

      const nextCursor = str(body.nextCursor);
      const totalCount = num(body.totalCount) ?? 0;
      const hasNextPage = q ? page * PAGE_SIZE < totalCount && body.jobs.length === PAGE_SIZE : Boolean(nextCursor) && body.jobs.length > 0;
      more = hasNextPage || collected.length > limit;
      if (collected.length >= limit || !hasNextPage) break;
      cursor = nextCursor;
    }

    return { jobs: collected.slice(0, limit), more };
  },

  async get(nativeId, ctx) {
    const match = COMPANY_JOB.exec(nativeId.trim());
    if (!match?.[1] || !match[2]) return null;
    const company = match[1].toLowerCase();
    const slug = match[2].toLowerCase();
    const body = await fetchJson<Rec>(ctx, `${HIMALAYAS_API}/companies/${encodeURIComponent(company)}/jobs/${encodeURIComponent(slug)}`, {
      label: `${LABEL} job ${company}/${slug}`,
      connector: ID,
      headers: authHeaders(ctx),
      authHelp: AUTH_HELP,
    });
    const row = rec(body.job) ?? rec(body);
    return row ? rowToJob(row) : null;
  },
});

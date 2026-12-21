import { defineVerifier, type Check } from "../../core/verifier.js";
import { isRecognizedGeoJson, validateGeoJson } from "./geojson.js";

function hasGeoJsonHint(name: string, mimeType: string): boolean {
  const normalizedName = name.toLowerCase();
  const normalizedMime = (mimeType.toLowerCase().split(";")[0] ?? "").trim();

  return normalizedName.endsWith(".geojson") || normalizedMime === "application/geo+json" || normalizedMime === "application/vnd.geo+json";
}

function hasJsonHint(name: string, mimeType: string): boolean {
  const normalizedName = name.toLowerCase();
  const normalizedMime = (mimeType.toLowerCase().split(";")[0] ?? "").trim();

  return normalizedName.endsWith(".json") || normalizedMime === "application/json";
}

/**
 * Cheap content-first filter.
 * GeoJSON is a JSON object, so files without a hint are only decoded
 * when their initial bytes plausibly contain a JSON object.
 */
function looksLikeJsonObject(bytes: Uint8Array): boolean {
  let index = 0;

  // Skip an optional UTF-8 BOM.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    index = 3;
  }

  // Skip JSON whitespace.
  while (bytes[index] === 0x20 || bytes[index] === 0x09 || bytes[index] === 0x0a || bytes[index] === 0x0d) {
    index += 1;
  }

  return bytes[index] === 0x7b; // {
}

export const geodeliver = defineVerifier({
  id: "geodeliver",
  name: "GeoDeliver",
  description: "Deterministic structural validation of GeoJSON evidence files.",

  deterministic: true,

  verify({ work }) {
    const files = work.filter((item): item is Extract<typeof item, { kind: "file" }> => item.kind === "file");

    if (work.length === 0) {
      const checks: Check[] = [
        {
          id: "no_geojson",
          ok: true,
          message: "No file input was provided for GeoJSON validation.",
        },
      ];

      return {
        verifier: "geodeliver",
        outcome: "pass" as const,
        checks,
        accepted_units: 0,
      };
    }

    if (files.length === 0) {
      return {
        verifier: "geodeliver",
        outcome: "pass" as const,
        checks: [],
      };
    }

    const checks: Check[] = [];
    let outcome: "pass" | "fail" | "uncertain" = "pass";
    let acceptedUnits = 0;
    let recognizedCount = 0;

    for (const file of files) {
      const geoJsonHint = hasGeoJsonHint(file.name, file.mime_type);
      const jsonHint = hasJsonHint(file.name, file.mime_type);
      const jsonCandidate = looksLikeJsonObject(file.bytes);

      // Avoid decoding obvious binary or unrelated files.
      if (!geoJsonHint && !jsonHint && !jsonCandidate) {
        continue;
      }

      let content: string;

      try {
        content = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes);
      } catch {
        checks.push({
          id: "invalid_utf8",
          ok: false,
          message: "The file appears to contain JSON but is not valid UTF-8 text.",
          file: file.name,
          details: { readable: false },
        });

        if (outcome !== "fail") {
          outcome = "uncertain";
        }

        continue;
      }

      let parsed: unknown;

      try {
        parsed = JSON.parse(content);
      } catch {
        if (geoJsonHint) {
          checks.push({
            id: "json_parse",
            ok: false,
            message: "The GeoJSON file contains invalid JSON and cannot be parsed.",
            file: file.name,
          });

          outcome = "fail";
        } else if (jsonHint || jsonCandidate) {
          checks.push({
            id: "unrecognised_json",
            ok: false,
            message: "The JSON file could not be parsed, so its GeoJSON structure cannot be determined.",
            file: file.name,
            details: { readable: false },
          });

          if (outcome !== "fail") {
            outcome = "uncertain";
          }
        }

        continue;
      }

      if (!isRecognizedGeoJson(parsed)) {
        continue;
      }

      recognizedCount += 1;

      const result = validateGeoJson(parsed);
      let fileHasError = false;
      let fileHasUncertainty = false;

      for (const issue of result.issues) {
        const isError = issue.level === "error";
        const isUncertain = issue.level === "uncertain";

        checks.push({
          id: issue.code,
          ok: !isError && !isUncertain,
          message: issue.message,
          file: file.name,
          details: {
            path: issue.path,
            level: issue.level,
            rootType: result.rootType,
          },
        });

        if (isError) {
          fileHasError = true;
        }

        if (isUncertain) {
          fileHasUncertainty = true;
        }
      }

      if (!fileHasError && !fileHasUncertainty) {
        acceptedUnits += 1;

        if (result.issues.length === 0) {
          checks.push({
            id: "geojson_valid",
            ok: true,
            message: "GeoJSON structure is valid.",
            file: file.name,
            details: {
              rootType: result.rootType,
              featureCount: result.featureCount,
              geometryCount: result.geometryCount,
            },
          });
        }
      }

      if (fileHasError) {
        outcome = "fail";
      } else if (fileHasUncertainty && outcome !== "fail") {
        outcome = "uncertain";
      }
    }

    if (recognizedCount === 0 && checks.length === 0) {
      return {
        verifier: "geodeliver",
        outcome: "pass" as const,
        checks: [],
      };
    }

    return {
      verifier: "geodeliver",
      outcome,
      checks,
      accepted_units: acceptedUnits,
    };
  },
});

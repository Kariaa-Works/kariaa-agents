/**
 * GeoJSON structural validation helpers.
 *
 * This module validates recognizable GeoJSON structures without attempting
 * to assess geographic meaning, topology, positional accuracy or reprojection.
 */

export type GeoJsonIssueLevel = "error" | "warning" | "uncertain";

export interface GeoJsonIssue {
  code: string;
  message: string;
  path: string;
  level: GeoJsonIssueLevel;
}

export interface GeoJsonValidationResult {
  recognized: boolean;
  rootType?: string;
  issues: GeoJsonIssue[];
  featureCount: number;
  geometryCount: number;
}

const GEOMETRY_TYPES = new Set(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"]);

const ROOT_TYPES = new Set([...GEOMETRY_TYPES, "Feature", "FeatureCollection"]);

const ROOT_METADATA_KEYS = new Set(["type", "bbox", "crs"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapePointerToken(value: string): string {
  return value.replace(/~/g, "~0").replace(/\//g, "~1");
}

function pointer(parent: string, key: string | number): string {
  return `${parent}/${escapePointerToken(String(key))}`;
}

function addIssue(issues: GeoJsonIssue[], code: string, message: string, path: string, level: GeoJsonIssueLevel): void {
  issues.push({ code, message, path, level });
}

/**
 * Conservative root detection.
 *
 * A JSON object is not treated as GeoJSON merely because it contains
 * a familiar "type" property.
 */
export function isRecognizedGeoJson(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }

  const type = value.type;

  if (typeof type !== "string" || !ROOT_TYPES.has(type)) {
    return false;
  }

  const hasDefiningMember =
    type === "FeatureCollection"
      ? "features" in value
      : type === "Feature"
        ? "geometry" in value || "properties" in value
        : type === "GeometryCollection"
          ? "geometries" in value
          : "coordinates" in value;

  if (hasDefiningMember) {
    return true;
  }

  const allowedKeys = new Set(ROOT_METADATA_KEYS);

  if (type === "Feature") {
    allowedKeys.add("id");
  }

  return Object.keys(value).every((key) => allowedKeys.has(key));
}

function validatePosition(value: unknown, path: string, issues: GeoJsonIssue[]): void {
  if (!Array.isArray(value)) {
    addIssue(issues, "invalid_position", "A position must be an array of numeric coordinates.", path, "error");
    return;
  }

  if (value.length < 2) {
    addIssue(issues, "position_too_short", "A position must contain at least longitude and latitude.", path, "error");
    return;
  }

  if (!value.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate))) {
    addIssue(issues, "invalid_coordinate_value", "Every coordinate must be a finite number.", path, "error");
    return;
  }

  const longitude = value[0] as number;
  const latitude = value[1] as number;

  if (longitude < -180 || longitude > 180) {
    addIssue(issues, "longitude_out_of_range", "Longitude must be between -180 and 180 degrees.", pointer(path, 0), "error");
  }

  if (latitude < -90 || latitude > 90) {
    addIssue(issues, "latitude_out_of_range", "Latitude must be between -90 and 90 degrees.", pointer(path, 1), "error");
  }

  if (value.length > 3) {
    addIssue(
      issues,
      "position_has_extra_dimensions",
      "Positions with more than three dimensions are discouraged by RFC 7946.",
      path,
      "warning",
    );
  }
}

function validatePositionArray(value: unknown, path: string, issues: GeoJsonIssue[], minimumLength = 0): void {
  if (!Array.isArray(value)) {
    addIssue(issues, "invalid_coordinates", "Coordinates must be an array.", path, "error");
    return;
  }

  if (value.length < minimumLength) {
    addIssue(issues, "insufficient_positions", `This coordinate array must contain at least ${minimumLength} positions.`, path, "error");
  }

  value.forEach((position, index) => {
    validatePosition(position, pointer(path, index), issues);
  });
}

function positionsEqual(first: unknown, last: unknown): boolean {
  return (
    Array.isArray(first) &&
    Array.isArray(last) &&
    first.length === last.length &&
    first.every((coordinate, index) => coordinate === last[index])
  );
}

function validateLineString(value: unknown, path: string, issues: GeoJsonIssue[]): void {
  validatePositionArray(value, path, issues, 2);
}

function validatePolygon(value: unknown, path: string, issues: GeoJsonIssue[]): void {
  if (!Array.isArray(value)) {
    addIssue(issues, "invalid_polygon_coordinates", "Polygon coordinates must be an array of linear rings.", path, "error");
    return;
  }

  value.forEach((ring, index) => {
    const ringPath = pointer(path, index);

    if (!Array.isArray(ring)) {
      addIssue(issues, "invalid_linear_ring", "A linear ring must be an array of positions.", ringPath, "error");
      return;
    }

    if (ring.length < 4) {
      addIssue(issues, "ring_too_short", "A linear ring must contain at least four positions.", ringPath, "error");
    }

    ring.forEach((position, positionIndex) => {
      validatePosition(position, pointer(ringPath, positionIndex), issues);
    });

    if (ring.length >= 2 && !positionsEqual(ring[0], ring[ring.length - 1])) {
      addIssue(issues, "ring_not_closed", "The first and last positions of a linear ring must be identical.", ringPath, "error");
    }
  });
}

function validateGeometry(value: unknown, path: string, issues: GeoJsonIssue[], counts: { geometries: number }): void {
  if (!isRecord(value)) {
    addIssue(issues, "invalid_geometry", "A geometry must be an object.", path, "error");
    return;
  }

  const type = value.type;

  if (typeof type !== "string" || !GEOMETRY_TYPES.has(type)) {
    addIssue(issues, "unknown_geometry_type", "The geometry type is missing or not supported.", pointer(path, "type"), "error");
    return;
  }

  counts.geometries += 1;

  if (type === "GeometryCollection") {
    if (!Array.isArray(value.geometries)) {
      addIssue(issues, "missing_geometries", "A GeometryCollection must contain a geometries array.", pointer(path, "geometries"), "error");
      return;
    }

    value.geometries.forEach((geometry, index) => {
      validateGeometry(geometry, pointer(pointer(path, "geometries"), index), issues, counts);
    });

    return;
  }

  if (!("coordinates" in value)) {
    addIssue(issues, "missing_coordinates", `${type} must contain a coordinates member.`, pointer(path, "coordinates"), "error");
    return;
  }

  const coordinates = value.coordinates;
  const coordinatesPath = pointer(path, "coordinates");

  switch (type) {
    case "Point":
      validatePosition(coordinates, coordinatesPath, issues);
      break;

    case "MultiPoint":
      validatePositionArray(coordinates, coordinatesPath, issues);
      break;

    case "LineString":
      validateLineString(coordinates, coordinatesPath, issues);
      break;

    case "MultiLineString":
      if (!Array.isArray(coordinates)) {
        addIssue(
          issues,
          "invalid_multiline_coordinates",
          "MultiLineString coordinates must be an array of lines.",
          coordinatesPath,
          "error",
        );
        break;
      }

      coordinates.forEach((line, index) => {
        validateLineString(line, pointer(coordinatesPath, index), issues);
      });
      break;

    case "Polygon":
      validatePolygon(coordinates, coordinatesPath, issues);
      break;

    case "MultiPolygon":
      if (!Array.isArray(coordinates)) {
        addIssue(
          issues,
          "invalid_multipolygon_coordinates",
          "MultiPolygon coordinates must be an array of polygons.",
          coordinatesPath,
          "error",
        );
        break;
      }

      coordinates.forEach((polygon, index) => {
        validatePolygon(polygon, pointer(coordinatesPath, index), issues);
      });
      break;
  }
}

function validateFeature(value: unknown, path: string, issues: GeoJsonIssue[], counts: { features: number; geometries: number }): void {
  if (!isRecord(value) || value.type !== "Feature") {
    addIssue(issues, "invalid_feature", "Each FeatureCollection item must be a Feature object.", path, "error");
    return;
  }

  counts.features += 1;

  if (!("geometry" in value)) {
    addIssue(issues, "missing_geometry", "A Feature must contain a geometry member.", pointer(path, "geometry"), "error");
  } else if (value.geometry === null) {
    addIssue(
      issues,
      "null_geometry",
      "This Feature has a null geometry and cannot be spatially evaluated.",
      pointer(path, "geometry"),
      "warning",
    );
  } else {
    validateGeometry(value.geometry, pointer(path, "geometry"), issues, counts);
  }

  if (!("properties" in value)) {
    addIssue(issues, "missing_properties", "A Feature must contain a properties member.", pointer(path, "properties"), "error");
  } else if (value.properties !== null && !isRecord(value.properties)) {
    addIssue(issues, "invalid_properties", "Feature properties must be an object or null.", pointer(path, "properties"), "error");
  }
}

/**
 * Validates the structural form of a recognizable GeoJSON document.
 *
 * This function does not validate topology, thematic accuracy,
 * positional accuracy, or complete RFC 7946 compliance.
 */
export function validateGeoJson(value: unknown): GeoJsonValidationResult {
  const issues: GeoJsonIssue[] = [];
  const counts = { features: 0, geometries: 0 };

  if (!isRecognizedGeoJson(value)) {
    return {
      recognized: false,
      issues: [],
      featureCount: 0,
      geometryCount: 0,
    };
  }

  const root = value as Record<string, unknown>;
  const rootType = root.type as string;

  if ("crs" in root) {
    addIssue(
      issues,
      "legacy_crs_member",
      "The legacy crs member is not interpreted. RFC 7946 uses WGS 84 longitude and latitude coordinates.",
      "/crs",
      "uncertain",
    );
  }

  if (rootType === "FeatureCollection") {
    if (!Array.isArray(root.features)) {
      addIssue(issues, "invalid_features", "A FeatureCollection must contain a features array.", "/features", "error");
    } else {
      root.features.forEach((feature, index) => {
        validateFeature(feature, pointer("/features", index), issues, counts);
      });
    }
  } else if (rootType === "Feature") {
    validateFeature(root, "", issues, counts);
  } else {
    validateGeometry(root, "", issues, counts);
  }

  return {
    recognized: true,
    rootType,
    issues,
    featureCount: counts.features,
    geometryCount: counts.geometries,
  };
}

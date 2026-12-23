import { describe, expect, it } from "vitest";
import { isRecognizedGeoJson, validateGeoJson } from "./geojson.js";

describe("isRecognizedGeoJson", () => {
  it("recognizes a Point", () => {
    expect(
      isRecognizedGeoJson({
        type: "Point",
        coordinates: [-75.5, 6.2],
      }),
    ).toBe(true);
  });

  it("recognizes a FeatureCollection", () => {
    expect(
      isRecognizedGeoJson({
        type: "FeatureCollection",
        features: [],
      }),
    ).toBe(true);
  });

  it("recognizes a Feature with geometry and properties", () => {
    expect(
      isRecognizedGeoJson({
        type: "Feature",
        geometry: null,
        properties: {},
      }),
    ).toBe(true);
  });

  it("does not recognize generic JSON", () => {
    expect(
      isRecognizedGeoJson({
        name: "My dataset",
        values: [1, 2, 3],
      }),
    ).toBe(false);
  });

  it("does not recognize TopoJSON", () => {
    expect(
      isRecognizedGeoJson({
        type: "Topology",
        arcs: [],
        objects: {},
      }),
    ).toBe(false);
  });

  it("does not recognize an unrelated object with type Point", () => {
    expect(
      isRecognizedGeoJson({
        type: "Point",
        label: "A location",
      }),
    ).toBe(false);
  });

  it("recognizes a geometry with missing coordinates", () => {
    expect(
      isRecognizedGeoJson({
        type: "Point",
      }),
    ).toBe(true);
  });
});

describe("validateGeoJson", () => {
  it("validates a valid Point", () => {
    const result = validateGeoJson({
      type: "Point",
      coordinates: [-75.5, 6.2],
    });

    expect(result.recognized).toBe(true);
    expect(result.rootType).toBe("Point");
    expect(result.issues).toHaveLength(0);
    expect(result.geometryCount).toBe(1);
  });

  it("validates a valid FeatureCollection", () => {
    const result = validateGeoJson({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [-75.5, 6.2],
          },
          properties: {
            name: "Medellin",
          },
        },
      ],
    });

    expect(result.recognized).toBe(true);
    expect(result.featureCount).toBe(1);
    expect(result.geometryCount).toBe(1);
    expect(result.issues).toHaveLength(0);
  });

  it("accepts an empty FeatureCollection", () => {
    const result = validateGeoJson({
      type: "FeatureCollection",
      features: [],
    });

    expect(result.recognized).toBe(true);
    expect(result.issues).toHaveLength(0);
    expect(result.featureCount).toBe(0);
  });

  it("detects an invalid longitude", () => {
    const result = validateGeoJson({
      type: "Point",
      coordinates: [-190, 6.2],
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "longitude_out_of_range",
        path: "/coordinates/0",
        level: "error",
      }),
    );
  });

  it("detects an invalid latitude", () => {
    const result = validateGeoJson({
      type: "Point",
      coordinates: [-75.5, 100],
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "latitude_out_of_range",
        path: "/coordinates/1",
        level: "error",
      }),
    );
  });

  it("detects a position with insufficient coordinates", () => {
    const result = validateGeoJson({
      type: "Point",
      coordinates: [6.2],
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "position_too_short",
        level: "error",
      }),
    );
  });

  it("detects non-finite coordinate values", () => {
    const result = validateGeoJson({
      type: "Point",
      coordinates: [Number.NaN, 6.2],
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid_coordinate_value",
        level: "error",
      }),
    );
  });

  it("warns about positions with more than three dimensions", () => {
    const result = validateGeoJson({
      type: "Point",
      coordinates: [-75.5, 6.2, 1500, 10],
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "position_has_extra_dimensions",
        level: "warning",
      }),
    );
  });

  it("detects a missing Feature geometry", () => {
    const result = validateGeoJson({
      type: "Feature",
      properties: {},
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_geometry",
        path: "/geometry",
        level: "error",
      }),
    );
  });

  it("detects missing Feature properties", () => {
    const result = validateGeoJson({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [-75.5, 6.2],
      },
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_properties",
        path: "/properties",
        level: "error",
      }),
    );
  });

  it("allows null Feature properties", () => {
    const result = validateGeoJson({
      type: "Feature",
      geometry: null,
      properties: null,
    });

    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.code).toBe("null_geometry");
    expect(result.issues[0]?.level).toBe("warning");
  });

  it("detects an unclosed polygon ring", () => {
    const result = validateGeoJson({
      type: "Polygon",
      coordinates: [
        [
          [-75, 6],
          [-74, 6],
          [-74, 7],
          [-75, 7],
        ],
      ],
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "ring_not_closed",
        level: "error",
      }),
    );
  });

  it("detects a polygon ring with fewer than four positions", () => {
    const result = validateGeoJson({
      type: "Polygon",
      coordinates: [
        [
          [-75, 6],
          [-74, 6],
          [-75, 6],
        ],
      ],
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "ring_too_short",
        level: "error",
      }),
    );
  });

  it("validates a closed polygon ring", () => {
    const result = validateGeoJson({
      type: "Polygon",
      coordinates: [
        [
          [-75, 6],
          [-74, 6],
          [-74, 7],
          [-75, 7],
          [-75, 6],
        ],
      ],
    });

    expect(result.issues).toHaveLength(0);
  });

  it("validates a MultiPoint", () => {
    const result = validateGeoJson({
      type: "MultiPoint",
      coordinates: [
        [-75, 6],
        [-74, 7],
      ],
    });

    expect(result.issues).toHaveLength(0);
    expect(result.geometryCount).toBe(1);
  });

  it("validates a MultiLineString", () => {
    const result = validateGeoJson({
      type: "MultiLineString",
      coordinates: [
        [
          [-75, 6],
          [-74, 7],
        ],
        [
          [-73, 5],
          [-72, 6],
        ],
      ],
    });

    expect(result.issues).toHaveLength(0);
  });

  it("validates a MultiPolygon", () => {
    const ring = [
      [-75, 6],
      [-74, 6],
      [-74, 7],
      [-75, 7],
      [-75, 6],
    ];

    const result = validateGeoJson({
      type: "MultiPolygon",
      coordinates: [[ring]],
    });

    expect(result.issues).toHaveLength(0);
  });

  it("validates a GeometryCollection", () => {
    const result = validateGeoJson({
      type: "GeometryCollection",
      geometries: [
        {
          type: "Point",
          coordinates: [-75, 6],
        },
        {
          type: "LineString",
          coordinates: [
            [-75, 6],
            [-74, 7],
          ],
        },
      ],
    });

    expect(result.issues).toHaveLength(0);
    expect(result.geometryCount).toBe(3);
  });

  it("detects legacy CRS as uncertainty", () => {
    const result = validateGeoJson({
      type: "Point",
      coordinates: [-75, 6],
      crs: {
        type: "name",
      },
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "legacy_crs_member",
        path: "/crs",
        level: "uncertain",
      }),
    );
  });

  it("returns unrecognized for generic JSON", () => {
    const result = validateGeoJson({
      name: "Dataset",
      values: [1, 2],
    });

    expect(result.recognized).toBe(false);
    expect(result.issues).toHaveLength(0);
  });

  it("detects missing FeatureCollection features", () => {
    const result = validateGeoJson({
      type: "FeatureCollection",
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid_features",
        path: "/features",
        level: "error",
      }),
    );
  });

  it("detects missing GeometryCollection geometries", () => {
    const result = validateGeoJson({
      type: "GeometryCollection",
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_geometries",
        path: "/geometries",
        level: "error",
      }),
    );
  });
});

import { describe, expect, it } from "vitest";
import { describeVerifierConformance } from "../../core/conformance.js";
import { AUDIO_TASK, file, textWork } from "../../../tests/helpers/media.js";
import { geodeliver } from "./index.js";

const encoder = new TextEncoder();

const validPoint = encoder.encode(
  JSON.stringify({
    type: "Point",
    coordinates: [-75.5636, 6.2518],
  }),
);

describeVerifierConformance(geodeliver, {
  pass: {
    job: AUDIO_TASK,
    work: [file("point.geojson", "application/geo+json", validPoint)],
  },
  fail: {
    job: AUDIO_TASK,
    work: [file("broken.geojson", "application/geo+json", encoder.encode("{ invalid json"))],
  },
  uncertain: {
    job: AUDIO_TASK,
    work: [file("unreadable.geojson", "application/geo+json", new Uint8Array([0xff, 0xfe]))],
  },
});

describe("GeoDeliver integration", () => {
  it("accepts valid GeoJSON even when the extension is not .geojson", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [file("evidence.txt", "text/plain", validPoint)],
    });

    expect(result.outcome).toBe("pass");
    expect(result.accepted_units).toBe(1);
  });

  it("skips generic JSON without producing a false positive", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [file("data.json", "application/json", encoder.encode('{"name":"Medellín"}'))],
    });

    expect(result.outcome).toBe("pass");
    expect(result.checks).toHaveLength(0);
  });

  it("skips TopoJSON", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [file("map.json", "application/json", encoder.encode('{"type":"Topology","objects":{}}'))],
    });

    expect(result.outcome).toBe("pass");
    expect(result.checks).toHaveLength(0);
  });

  it("fails malformed files identified as GeoJSON", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [file("broken.geojson", "application/json", encoder.encode("{ invalid"))],
    });

    expect(result.outcome).toBe("fail");
    expect(result.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: "json_parse", ok: false })]));
  });

  it("returns uncertain for unreadable GeoJSON bytes", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [file("unreadable.geojson", "application/geo+json", new Uint8Array([0xff, 0xfe]))],
    });

    expect(result.outcome).toBe("uncertain");
    expect(result.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "invalid_utf8",
          details: expect.objectContaining({ readable: false }),
        }),
      ]),
    );
  });

  it("returns uncertain for malformed generic JSON", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [file("data.json", "application/json", encoder.encode("{ invalid"))],
    });

    expect(result.outcome).toBe("uncertain");
    expect(result.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: "unrecognised_json" })]));
  });

  it("keeps valid accepted units when another file fails", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [
        file("valid.geojson", "application/geo+json", validPoint),
        file("broken.geojson", "application/geo+json", encoder.encode("{ invalid")),
      ],
    });

    expect(result.outcome).toBe("fail");
    expect(result.accepted_units).toBe(1);
  });

  it("does not classify text-only work as missing input", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [textWork("This is contextual text, not a GeoJSON file.")],
    });

    expect(result.outcome).toBe("pass");
    expect(result.checks).toHaveLength(0);
  });

  it("skips obvious binary files without decoding them as JSON", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [
        file("photo.png", "image/png", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])),
        file("audio.mp3", "audio/mpeg", new Uint8Array([73, 68, 51, 4, 0, 0])),
      ],
    });

    expect(result.outcome).toBe("pass");
    expect(result.checks).toHaveLength(0);
  });

  it("returns uncertain for malformed JSON-looking content without file hints", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [file("evidence.txt", "text/plain", encoder.encode("{ invalid json"))],
    });

    expect(result.outcome).toBe("uncertain");
    expect(result.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: "unrecognised_json" })]));
  });

  it("returns uncertain for invalid UTF-8 in JSON-looking content without file hints", async () => {
    const result = await geodeliver.verify({
      job: AUDIO_TASK,
      work: [file("evidence.txt", "text/plain", new Uint8Array([0x7b, 0xff, 0x7d]))],
    });

    expect(result.outcome).toBe("uncertain");
    expect(result.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: "invalid_utf8" })]));
  });
});

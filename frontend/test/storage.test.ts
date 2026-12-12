import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS, loadOptions, saveOptions } from "../src/lib/storage";

describe("option storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to original size and the source directory", () => {
    const options = loadOptions();
    expect(options.width).toBe(0);
    expect(options.output).toBe("source");
    expect(options).toMatchObject(DEFAULT_OPTIONS);
  });

  it("migrates old defaults once without losing other choices", () => {
    localStorage.setItem(
      "b2v_options_v1",
      JSON.stringify({
        imageFormat: "png",
        width: 1240,
        quality: 75,
        output: "library",
        keepPages: true,
        zip: false,
      }),
    );
    const migrated = loadOptions();
    expect(migrated.width).toBe(0);
    expect(migrated.output).toBe("source");
    expect(migrated.imageFormat).toBe("png");
    expect(migrated.quality).toBe(75);
  });

  it("keeps non-default legacy choices", () => {
    localStorage.setItem(
      "b2v_options_v1",
      JSON.stringify({ width: 1080, output: "custom", keepPages: false, zip: true }),
    );
    const options = loadOptions();
    expect(options.width).toBe(1080);
    expect(options.output).toBe("custom");
    expect(options.keepPages).toBe(false);
    expect(options.zip).toBe(true);
  });

  it("respects choices saved by the current version", () => {
    saveOptions({ ...DEFAULT_OPTIONS, width: 1240, output: "library" });
    const options = loadOptions();
    expect(options.width).toBe(1240);
    expect(options.output).toBe("library");
  });
});

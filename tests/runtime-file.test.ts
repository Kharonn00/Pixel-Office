import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getRuntimeFilePath,
  isProcessAlive,
  readRuntimeInfo,
  removeRuntimeInfo,
  writeRuntimeInfo,
} from "../server/runtime-file.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pixel-office-rt-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("runtime-file", () => {
  it("resolves PIXEL_OFFICE_RUNTIME_FILE first, then LOCALAPPDATA, then PLUGIN_DATA", () => {
    expect(
      getRuntimeFilePath({ PIXEL_OFFICE_RUNTIME_FILE: "C:\\tmp\\custom.json" })
    ).toBe("C:\\tmp\\custom.json");

    expect(getRuntimeFilePath({ LOCALAPPDATA: "C:\\Users\\A\\AppData\\Local" })).toBe(
      path.join("C:\\Users\\A\\AppData\\Local", "pixel-office", "runtime.json")
    );

    expect(getRuntimeFilePath({ PLUGIN_DATA: "C:\\plugin-data" })).toBe(
      path.join("C:\\plugin-data", "runtime.json")
    );
  });

  it("writes, reads, and removes runtime info cleanly", () => {
    const dir = makeTempDir();
    const file = path.join(dir, "nested", "runtime.json");
    const info = { port: 4789, pid: process.pid, token: "abc123", startedAt: 1700000000 };

    writeRuntimeInfo(file, info);
    expect(readRuntimeInfo(file)).toEqual(info);

    removeRuntimeInfo(file);
    expect(readRuntimeInfo(file)).toBeNull();
  });

  it("returns null on missing or corrupt runtime.json", () => {
    const dir = makeTempDir();
    const missing = path.join(dir, "missing.json");
    expect(readRuntimeInfo(missing)).toBeNull();

    const corrupt = path.join(dir, "corrupt.json");
    fs.writeFileSync(corrupt, "{not-valid-json", "utf8");
    expect(readRuntimeInfo(corrupt)).toBeNull();
  });

  it("detects live current pid and dead pid accurately", () => {
    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(99999999)).toBe(false);
    expect(isProcessAlive(-1)).toBe(false);
  });
});

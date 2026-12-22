import { describe, expect, it } from "vitest";
import { calculate, formatNumber, looksLikeSum } from "./calc";
import { formatDuration, parseDuration, stopwatchTime, timerLeft } from "./clock";
import { DEV_TOOLS, readTime } from "./dev";
import { convert } from "./units";

const run = (id: string, input: string) => DEV_TOOLS.find((t) => t.id === id)!.run(input);

describe("calculator", () => {
  it.each([
    ["2+3*4", 14],
    ["(2+3)*4", 20],
    ["2^3^2", 512],
    ["-2^2", -4],
    ["2^-1", 0.5],
    ["10/4", 2.5],
    ["1,5 + 0,5", 2],
    ["200 + 10%", 220],
    ["200 - 10%", 180],
    ["50%", 0.5],
    ["17 % 5", 2],
    ["200 * 10%", 20],
    ["5!", 120],
    ["2pi", 2 * Math.PI],
    ["3(4+1)", 15],
    ["sqrt(16) + abs(-3)", 7],
    ["sqrt 9", 3],
    ["log2(1024)", 10],
    ["0xff + 0b11", 258],
    ["6 × 7 ÷ 2 − 1", 20],
    ["1e3 + 1", 1001],
    ["(1+2", 3],
  ])("%s = %s", (text, value) => expect(calculate(text)).toBeCloseTo(value, 10));

  it("does not take other text for a sum", () => {
    for (const text of ["", "hello", "2 +", "1 2", "constructor(1)", "alert(1)", "2..3", "(-1)!"]) expect(calculate(text), text).toBeNull();
    expect(["2+3", "12*4", "sqrt(2)", "50% ", "3 * (2 + 1)"].map(looksLikeSum)).toEqual([true, true, true, true, true]);
    expect(["2026-12-24", "2026-12", "c++", "42", "foo-bar", "v1.2"].map(looksLikeSum)).toEqual([false, false, false, false, false, false]);
  });

  it("writes results without noise", () => {
    expect([0.1 + 0.2, 1234567.5, -12345, 1 / 0, 1e20, 1234].map(formatNumber)).toEqual(["0.3", "1\u202f234\u202f567.5", "−12\u202f345", "∞", "100000000000000000000", "1234"]);
  });
});

describe("units", () => {
  it("converts both ways", () => {
    expect(convert("Length", 1, "mi", "km")).toBeCloseTo(1.609344);
    expect(convert("Temperature", 100, "C", "F")).toBeCloseTo(212);
    expect(convert("Temperature", -40, "F", "C")).toBeCloseTo(-40);
    expect(convert("Data", 1, "GiB", "MB")).toBeCloseTo(1073.741824);
  });
});

describe("developer tools", () => {
  it("formats, encodes and explains", async () => {
    expect(run("json", '{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(() => run("json", "{a}")).toThrow();
    expect(run("b64", "Grüße 🌙")).toBe("R3LDvMOfZSDwn4yZ");
    expect(run("unb64", "R3LDvMOfZSDwn4yZ")).toBe("Grüße 🌙");
    expect(() => run("unb64", "%%%")).toThrow("no Base64");
    expect(run("unurl", "a%20b+c")).toBe("a b c");
    expect(run("jwt", `${btoa('{"alg":"HS256"}')}.${btoa('{"sub":"1"}')}.x`)).toContain('"sub": "1"');
    expect(run("bases", "0xff")).toContain("0b1111_1111");
    expect(() => run("bases", "1.5")).toThrow("whole number");
    expect(await run("hash", "abc")).toContain("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(String(await run("uuid", "3")).split("\n")).toHaveLength(3);
    expect(run("count", "Grüße an alle")).toContain("Words       3");
  });

  it("reads times in seconds, milliseconds and dates", () => {
    expect(readTime("1798000000")).toContain("2026-12-23T04:26:40.000Z");
    expect(readTime("1798000000000")).toContain("Unix          1798000000");
    expect(readTime("2026-12-24T18:00:00Z")).toContain("Unix          1798135200");
    expect(() => readTime("soon")).toThrow();
  });
});

describe("clock", () => {
  it("reads and writes durations", () => {
    expect(["10", "1:30", "1:00:00", "1h 20m", "45s", "2,5"].map(parseDuration)).toEqual([600_000, 90_000, 3_600_000, 4_800_000, 45_000, 150_000]);
    expect(["", "0", "abc", "5 apples", "1:75x"].map(parseDuration)).toEqual([null, null, null, null, null]);
    expect([formatDuration(247_000), formatDuration(3_909_000), formatDuration(1), formatDuration(61_250, true)]).toEqual(["4:07", "1:05:09", "0:01", "1:01.2"]);
  });

  it("lives by the wall clock", () => {
    expect(timerLeft({ total: 60, endsAt: 1000, left: 60 }, 400)).toBe(600);
    expect(timerLeft({ total: 60, endsAt: 1000, left: 60 }, 5000)).toBe(0);
    expect(timerLeft({ total: 60, endsAt: null, left: 33 }, 5000)).toBe(33);
    expect(stopwatchTime({ startedAt: 1000, elapsed: 500, laps: [] }, 2500)).toBe(2000);
  });
});

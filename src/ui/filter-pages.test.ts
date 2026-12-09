import { describe, expect, it } from "vitest";
import { areasOf } from "../config/regions.ts";
import { areaMatches } from "./filter-pages.ts";

describe("the Area page's search", () => {
  const kyoto = areasOf("kyoto");
  const find = (q: string) => kyoto.sections.flatMap((s) => s.chips.filter((c) => areaMatches(q, c, s.label)).map((c) => c.label));

  it("finds a chip by its name, any case, without its punctuation", () => {
    expect(find("gion")).toContain("Gion");
    expect(find("nanzenji")).toEqual(["Okazaki · Nanzenji"]);
    expect(find("okazaki nanzen")).toEqual(["Okazaki · Nanzenji"]);
  });

  it("finds a merged chip by a raw area inside it", () => {
    expect(find("shijo-karasuma")).toEqual(["Karasuma"]);
  });

  it("finds a whole section by its heading, and chips by their ward as written", () => {
    const higashiyama = kyoto.sections.find((s) => s.label === "Higashiyama")!.chips.map((c) => c.label);
    expect(find("Higashiyama")).toEqual(expect.arrayContaining(higashiyama));
    expect(find("下京区").length).toBeGreaterThan(1);
  });

  it("shows everything for an empty query, and nothing for nonsense", () => {
    expect(find("")).toHaveLength(kyoto.chips.length);
    expect(find("   ")).toHaveLength(kyoto.chips.length);
    expect(find("zzzz")).toEqual([]);
  });
});

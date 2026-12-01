/**
 * Validate every layer's data file (data/<id>.csv, the source of truth)
 * and copy it to public/data/<id>.csv so the built site serves it: the
 * app fetches it from there, and falls back to the same copy when there
 * is no network and no cache.
 *
 * Run with Node 26, which executes TypeScript directly:
 *   node scripts/snapshot-data.ts
 *
 * Fails the build on any parse warning: a missing required column, a bad
 * ID (blank, non-integer, repeated), a facet value outside the configured
 * list, an area that is blank, unknown or in another ward than the address, a malformed date. The
 * data is in the repo, so a warning is an edit to fix, not a condition
 * to tolerate.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { layers } from "../src/config/layers.ts";
import { regionOptions } from "../src/config/regions.ts";
import { formatIdReport, idReport } from "../src/data/ids.ts";
import { parseLayerCsv } from "../src/data/parse.ts";
import type { Place } from "../src/data/types.ts";
import { parseFlights, parsePlans, staysFrom, type PlanWarning } from "../src/plan/parse.ts";

const DATA_DIR = path.resolve(import.meta.dirname, "..", "data");
const OUT_DIR = path.resolve(import.meta.dirname, "..", "public", "data");

await mkdir(OUT_DIR, { recursive: true });

let failed = false;
/** Every place, closed ones included: Japlan's plans and stays are checked against them. */
const allPlaces: Place[] = [];
for (const layer of layers) {
  const source = path.join(DATA_DIR, `${layer.id}.csv`);
  const out = path.join(OUT_DIR, `${layer.id}.csv`);
  try {
    const text = await readFile(source, "utf8");
    const result = parseLayerCsv(text, layer, regionOptions());
    const { places, warnings } = result;
    allPlaces.push(...places);
    console.log(`${layer.id}: ${places.length} places, ${warnings.length} warnings`);
    for (const w of warnings) {
      console.log(`  row ${w.row ?? "?"}${w.column ? ` ${w.column}` : ""}: ${w.message}`);
    }
    for (const line of formatIdReport(layer, idReport(layer, result))) console.log(`  ${line}`);
    if (warnings.length > 0) {
      failed = true;
      console.error(`${layer.id}: FAILED: fix ${path.relative(process.cwd(), source)} (npm run ids shows the next free ID)`);
      continue;
    }
    await writeFile(out, text);
    console.log(`  -> ${path.relative(process.cwd(), out)}`);
  } catch (e) {
    failed = true;
    console.error(`${layer.id}: FAILED: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// Japlan's files (docs/proposals/m8b-day-timetable.md): checked the same way, then copied beside the layers.
const report = (name: string, count: number, warnings: PlanWarning[]) => {
  console.log(`${name}: ${count}, ${warnings.length} warnings`);
  for (const w of warnings) console.log(`  ${w.file}${w.row ? ` row ${w.row}` : ""}: ${w.message}`);
  if (warnings.length > 0) failed = true;
};
for (const file of ["flights.csv", "plans.csv"]) {
  try {
    const text = await readFile(path.join(DATA_DIR, file), "utf8");
    const { warnings, count } =
      file === "flights.csv"
        ? (({ flights, warnings }) => ({ warnings, count: flights.length }))(parseFlights(text))
        : (({ plans, warnings }) => ({ warnings, count: plans.length }))(parsePlans(text, allPlaces));
    report(file === "flights.csv" ? "flights" : "plans", count, warnings);
    if (warnings.length === 0) {
      await writeFile(path.join(OUT_DIR, file), text);
      console.log(`  -> ${path.relative(process.cwd(), path.join(OUT_DIR, file))}`);
    }
  } catch (e) {
    failed = true;
    console.error(`${file}: FAILED: ${e instanceof Error ? e.message : String(e)}`);
  }
}
const stays = staysFrom(allPlaces);
report("stays (lodging Check-in/Check-out)", stays.stays.length, stays.warnings);

if (failed) process.exit(1);

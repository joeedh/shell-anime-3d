import { existsSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import type { V3 } from "../../src/widthfield/outline";
import { hemisphereViews } from "../../src/widthfield/views";
import { digest } from "./band";
import { cDirs, cSettings, fixedSettings, QUICK, SPECS } from "./views_runs";

/**
 * Lost LM trials as `bandSolve`'s trial log leaves them: `<leg>.lost<it>.<trial>` entries in a
 * store's ckpt directory ({start, c, views}), and the reasons, which are only in its log.txt.
 * Used by the validity-edge tool (one key) and the lost-trial census (all of them).
 */

export interface LostTrial {
  key: string;
  /** The leg's store key; the group of a trial is (leg, it, view). */
  leg: string;
  it: number;
  trial: number;
  /** The scene tag (T3, T4). */
  tag: string;
  /** "views" for the solve-view study, else the coupling study's stage (R60-1, B30, ...). */
  study: string;
  /** The run's solve views, or undefined when the key can't be placed (`unplaced` says why). */
  dirs?: V3[];
  unplaced?: string;
  /** The basis spacing: 30 for the coupling study's B30 fields, else 60. */
  h: number;
}

const VIEWS_KEY = /^(T\d)-p\d+-views-([^-]+)-([^-]+)-([0-9a-f]{8}-\d+)\.lost(\d+)\.(\d+)$/;
const COUPLING_KEY = /^(T\d)-p\d+-([^.]+)\.lost(\d+)\.(\d+)$/;

/** Where a lost key came from: its leg, iteration and trial, scene, views and basis. */
export function placeLost(key: string): LostTrial {
  const m = VIEWS_KEY.exec(key);
  if (m) {
    const [, tag, run, name, hash, it, trial] = m;
    const leg = key.replace(/\.lost\d+\.\d+$/, "");
    const base = { key, leg, it: Number(it), trial: Number(trial), tag, study: "views", h: 60 };
    if (QUICK) return { ...base, unplaced: "VIEWS_QUICK=1 cuts every view set; unset it" };
    const spec = SPECS[run];
    if (!spec) return { ...base, unplaced: `no run ${run} in SPECS` };
    const k = Number(name.replace("leg", ""));
    if ("r" in spec && !name.startsWith("leg")) return { ...base, unplaced: `C run with leg ${name}` };
    const dirs = "r" in spec ? cDirs(spec.r, k) : spec.dirs;
    const set = "r" in spec ? cSettings : fixedSettings(spec.dirs, spec.lambda);
    // the leg key's digest (`legKey`), so a view set that has changed since is not guessed
    const tag8 = digest([
      ...dirs.flatMap((d) => [...d]),
      set.tolE ?? 0,
      set.lambda ?? 0,
      set.steps,
      set.checkEvery ?? 0,
    ]);
    if (tag8 !== hash) return { ...base, unplaced: `digest ${hash} is not SPECS' ${tag8}` };
    return { ...base, dirs };
  }
  const c = COUPLING_KEY.exec(key);
  if (!c) throw new Error(`${key} is not a lost-trial key`);
  const [, tag, stage, it, trial] = c;
  return {
    key,
    leg: key.replace(/\.lost\d+\.\d+$/, ""),
    it: Number(it),
    trial: Number(trial),
    tag,
    study: stage,
    dirs: hemisphereViews(16),
    h: stage.startsWith("B30") ? 30 : 60,
  };
}

/** Every lost-trial key in a store directory, sorted by leg, iteration and trial. */
export function lostKeys(dir: string): string[] {
  const ck = join(dir, "ckpt");
  if (!existsSync(ck)) return [];
  const keys = readdirSync(ck)
    .filter((f) => /\.lost\d+\.\d+\.json$/.test(f) && !f.endsWith(".stale.json"))
    .map((f) => f.slice(0, -".json".length));
  const num = (k: string) => (/\.lost(\d+)\.(\d+)$/.exec(k) ?? []).slice(1).map(Number);
  return keys.sort((a, b) => {
    const la = a.replace(/\.lost.*$/, ""),
      lb = b.replace(/\.lost.*$/, "");
    if (la !== lb) return la < lb ? -1 : 1;
    const [ia, ta] = num(a),
      [ib, tb] = num(b);
    return ia - ib || ta - tb;
  });
}

/**
 * The logged reasons of every lost trial in a store's log.txt: key → (view → reason). A
 * resumed run can log a trial twice; the last line wins.
 */
export function lostReasons(dir: string): Map<string, Map<number, string>> {
  const out = new Map<string, Map<number, string>>();
  const f = join(dir, "log.txt");
  if (!existsSync(f)) return out;
  const line = /^\S+ (\S+) trial (\d+)\.(\d+): μ \S+ lost \((.*)\)(?:, E \S+ → \S+)?, predicted drop/;
  for (const l of readFileSync(f, "utf-8").split("\n")) {
    const m = line.exec(l);
    if (!m) continue;
    const views = new Map<number, string>();
    for (const part of m[4].split(/; (?=view \d+: )/)) {
      const v = /^view (\d+): (.*)$/.exec(part);
      if (v) views.set(Number(v[1]), v[2]);
    }
    out.set(`${m[1]}.lost${m[2]}.${m[3]}`, views);
  }
  return out;
}

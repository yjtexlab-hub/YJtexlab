import { createHash } from "node:crypto";
import { readCatalog } from "../swatches/sheets";
import type { Pattern } from "@/app/swatches/catalog";

type Photo = { url: string; alt: string };
export type YarnGroup = { id: string; label: string; codes: string[]; images: Photo[] };
function reviewedSplit(source: string | undefined): string[][] {
  if (!source || source.length > 1000) throw new Error("yarn_schedule_split_unconfigured");
  const value: unknown = JSON.parse(source);
  if (!Array.isArray(value) || value.length !== 3 || !value.every(part =>
    Array.isArray(part) && part.length > 0 && part.every(sku => typeof sku === "string" && skuPattern.test(sku)))) {
    throw new Error("yarn_schedule_split_invalid");
  }
  const all = value.flat();
  if (all.length !== 13 || new Set(all).size !== 13) throw new Error("yarn_schedule_split_invalid");
  return value as string[][];
}
const skuPattern = /^[TS]\d{1,3}$/;

export function projectYarnGroups(patterns: Pattern[], splitConfig = process.env.SWATCH_YARN_SURVEY_SPLIT_CODES): YarnGroup[] {
  const approvedSplit = reviewedSplit(splitConfig);
  const special = approvedSplit.flat();
  if (patterns.length !== 58) throw new Error("yarn_schedule_master_changed");
  const seen = new Set<string>();
  let splitCount = 0;
  const groups = patterns.flatMap(pattern => {
    const codes = pattern.variants.map(variant => variant.sku.trim());
    if (!codes.length || codes.some(sku => !skuPattern.test(sku) || seen.has(sku)) ||
        new Set(codes).size !== codes.length) throw new Error("yarn_schedule_sku_invalid");
    codes.forEach(sku => seen.add(sku));
    const subsets = codes.some(sku => special.includes(sku)) ? approvedSplit : [codes];
    if (subsets.length !== 1) {
      if (codes.length !== special.length || !special.every(sku => codes.includes(sku))) {
        throw new Error("yarn_schedule_split_changed");
      }
      splitCount++;
    }
    return subsets.map(members => {
      const stable = [...members].sort().join(",");
      const id = "g_" + createHash("sha256").update(stable).digest("hex").slice(0, 24);
      const label = members.length === 1 ? members[0] : members[0] + "–" + members[members.length - 1];
      return { id, label, codes: members, images: members.map(sku => ({
        url: "/api/swatch-yarn-survey/photo?sku=" + encodeURIComponent(sku),
        alt: sku + " 원단 앞면",
      })) };
    });
  });
  if (splitCount !== 1 || groups.length !== 60 || seen.size !== 236) throw new Error("yarn_schedule_scope_changed");
  return groups;
}

let memo: { expires: number; data: Promise<YarnGroup[]> } | undefined;
export async function readYarnGroups(): Promise<YarnGroup[]> {
  if (memo && memo.expires > Date.now()) return memo.data;
  const value = readCatalog().then(catalog => projectYarnGroups(catalog.patterns));
  memo = { expires: Date.now() + 60000, data: value };
  try { return await value; } catch (error) {
    if (memo?.data === value) memo = undefined;
    throw error;
  }
}

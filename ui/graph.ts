/** Pure helpers behind the graph and the overview: links, reading order, layout and hints. */
import { Graph, layout as dagreLayout } from "@dagrejs/dagre";
import type { FileChange, Relationship, Review, Section } from "./types";

export const NODE = { width: 204, height: 62 };

/** Every link in the review. A described relationship replaces the plain import it explains. */
export function edgesOf(review: Review): Relationship[] {
  const merged = new Map<string, Relationship>();
  for (const edge of [...(review.links ?? []), ...review.relationships])
    merged.set(`${edge.source}\n${edge.target}`, edge);
  return [...merged.values()];
}

export function neighbours(edges: Relationship[], path: string) {
  return {
    uses: edges.filter((e) => e.source === path),
    usedBy: edges.filter((e) => e.target === path),
  };
}

// Most specific folders first: web/hooks is client state, api/services is a service.
const AREAS: [RegExp, string][] = [
  [
    /(^|\/)(tests?|spec|__tests__|e2e)(\/|$)|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+$|_test\.go$/i,
    "Tests",
  ],
  [
    /(^|\/)(db|models?|entities|repositor(y|ies)|schemas?|migrations?|prisma)(\/|$)|\.sql$/i,
    "Data",
  ],
  [/(^|\/)(services?|domain|usecases?|core|lib)(\/|$)/i, "Services"],
  [/(^|\/)(hooks?|stores?|state|composables)(\/|$)/i, "Client state"],
  [
    /(^|\/)(api|routes?|controllers?|handlers?|endpoints?|server)(\/|$)/i,
    "API",
  ],
  [
    /(^|\/)(pages?|views?|screens?|components?|ui|web|frontend|client|app)(\/|$)|\.(tsx|jsx|vue|svelte|html|css)$/i,
    "Interface",
  ],
];
export function areaOf(path: string): string {
  return AREAS.find(([pattern]) => pattern.test(path))?.[1] ?? "Other";
}

/** Foundations before the code that depends on them, tests last. Alphabetical order hides both. */
const READING = [
  "Data",
  "Services",
  "API",
  "Client state",
  "Interface",
  "Other",
  "Tests",
];
export function inReadingOrder(paths: string[]): string[] {
  const rank = (path: string) => READING.indexOf(areaOf(path));
  return [...paths].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** The whole review as one path: feature by feature, each file once. */
export function reviewOrder(review: Review): string[] {
  return [...new Set(review.sections.flatMap((s) => inReadingOrder(s.files)))];
}

/** Sections that review part (or all) of a file. */
export function owners(review: Review, path: string): Section[] {
  return review.sections.filter((s) => s.files.includes(path));
}

/** For a file shared by several features, the feature that owns each hunk of its diff. */
export function hunkOwners(review: Review, path: string): Section[] {
  const result: Section[] = [];
  for (const section of review.sections)
    for (const ref of section.hunks ?? [])
      if (ref.path === path) for (const i of ref.hunks) result[i] = section;
  return result;
}

export type Areas = { name: string; files: FileChange[] }[];

/** Files per area. Falls back to top folders when names say little about the role. */
export function areasOf(files: FileChange[]): Areas {
  const known = files.filter((f) => areaOf(f.path) !== "Other").length;
  const prefix = commonFolder(files.map((f) => f.path));
  const keyOf =
    known * 2 >= files.length
      ? (f: FileChange) => areaOf(f.path)
      : (f: FileChange) => {
          const rest = f.path.slice(prefix.length);
          return rest.includes("/") ? rest.split("/")[0] : "Top level";
        };
  const groups = new Map<string, FileChange[]>();
  for (const file of files)
    groups.set(keyOf(file), [...(groups.get(keyOf(file)) ?? []), file]);
  const sorted = [...groups]
    .map(([name, files]) => ({ name, files }))
    .sort((a, b) => b.files.length - a.files.length);
  if (sorted.length <= 7) return sorted;
  const rest = sorted.slice(6).flatMap((g) => g.files);
  return [...sorted.slice(0, 6), { name: "Everything else", files: rest }];
}

function commonFolder(paths: string[]): string {
  const folders = paths.map((p) => p.split("/").slice(0, -1));
  let n = 0;
  while (folders[0]?.[n] && folders.every((f) => f[n] === folders[0][n])) n++;
  return (folders[0] ?? [])
    .slice(0, n)
    .map((part) => part + "/")
    .join("");
}

/** Files that deserve extra attention, each with the plain reason. */
export function closerLook(review: Review, edges: Relationship[]) {
  const changed = new Map(review.files.map((f) => [f.path, f]));
  const found: { path: string; reason: string; score: number }[] = [];
  for (const file of review.files) {
    const { usedBy } = neighbours(edges, file.path);
    const live = usedBy.filter(
      (e) => changed.get(e.source)?.status !== "deleted",
    );
    const lines = file.additions + file.deletions;
    const open = review.comments.filter(
      (c) => c.path === file.path && !c.resolved,
    ).length;
    if (file.status === "deleted" && live.length)
      found.push({
        path: file.path,
        reason: `Deleted, but ${labelOf(review, live[0].source)} still uses it`,
        score: 1000,
      });
    else if (live.length >= 3)
      found.push({
        path: file.path,
        reason: `${live.length} changed files depend on it`,
        score: 100 + live.length,
      });
    else if (lines >= 200)
      found.push({
        path: file.path,
        reason: `Large change, ${lines} lines`,
        score: 90 + lines / 1000,
      });
    else if (/\.sql$|(^|\/)migrations?\//i.test(file.path))
      found.push({
        path: file.path,
        reason: "Changes the database schema",
        score: 80,
      });
    else if (open)
      found.push({
        path: file.path,
        reason: `${open} open ${open === 1 ? "comment" : "comments"}`,
        score: 50 + open,
      });
    else if (!file.patch)
      found.push({
        path: file.path,
        reason: "No text diff, open it on the original site",
        score: 40,
      });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, 5);
}

export const nameOf = (path: string) => path.split("/").at(-1)!;
/** The file name, with its folder when another changed file has the same name. */
export function labelOf(review: Review, path: string): string {
  const name = nameOf(path);
  const twin = review.files.some(
    (f) => f.path !== path && nameOf(f.path) === name,
  );
  return twin ? path.split("/").slice(-2).join("/") : name;
}
export const folderOf = (path: string) =>
  path.split("/").slice(0, -1).join("/");

export type Size = { width: number; height: number };
/** How large the cards get when a drawing is fitted into the canvas. */
const scale = (drawing: Size, canvas: Size) =>
  Math.min(1.1, canvas.width / drawing.width, canvas.height / drawing.height);

/**
 * A file sits before what it uses, so foundations collect at the end.
 * The graph runs down or to the right, whichever leaves larger cards in this canvas.
 */
export function layout(paths: string[], edges: Relationship[], canvas: Size) {
  const down = arrange(paths, edges, "TB");
  const right = arrange(paths, edges, "LR");
  return scale(down, canvas) > scale(right, canvas) ? down : right;
}

function arrange(
  paths: string[],
  edges: Relationship[],
  direction: "TB" | "LR",
) {
  const down = direction === "TB";
  const shown = new Set(paths);
  const visible = edges.filter(
    (e) => shown.has(e.source) && shown.has(e.target),
  );
  const linked = new Set(visible.flatMap((e) => [e.source, e.target]));
  const positions = new Map<string, { x: number; y: number }>();
  let bottom = 0;
  let width = 0;
  if (linked.size) {
    const graph = new Graph();
    graph.setGraph({
      rankdir: direction,
      nodesep: 22,
      ranksep: down ? 58 : 90,
    });
    graph.setDefaultEdgeLabel(() => ({}));
    for (const path of paths)
      if (linked.has(path)) graph.setNode(path, { ...NODE });
    for (const edge of visible) graph.setEdge(edge.source, edge.target);
    dagreLayout(graph);
    for (const path of linked) {
      const node = graph.node(path) as { x: number; y: number };
      const x = node.x - NODE.width / 2;
      const y = node.y - NODE.height / 2;
      positions.set(path, { x, y });
      bottom = Math.max(bottom, y + NODE.height);
      width = Math.max(width, x + NODE.width);
    }
  }
  // Files without links go in a tidy grid below, instead of stretching the graph.
  const loose = paths.filter((p) => !linked.has(p));
  const step = { x: NODE.width + 24, y: NODE.height + 18 };
  const columns = Math.max(
    3,
    Math.round(width / step.x),
    Math.ceil(Math.sqrt(loose.length / 2)),
  );
  const top = bottom && bottom + 48;
  loose.forEach((path, i) => {
    const x = (i % columns) * step.x;
    const y = top + Math.floor(i / columns) * step.y;
    positions.set(path, { x, y });
    bottom = Math.max(bottom, y + NODE.height);
    width = Math.max(width, x + NODE.width);
  });
  return { positions, edges: visible, down, width, height: bottom };
}

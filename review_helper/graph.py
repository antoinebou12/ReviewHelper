"""Links between files: which changed file imports, tests or replaces which other file.

Imports usually sit at the top of a file, outside the diff, so links are read from whole files
when the provider can supply them and from the patch otherwise. Only the resolved links are kept.
This module resolves imports exactly; mentions.py finds links in any language.
"""

import re
from collections import defaultdict
from pathlib import PurePosixPath

from .mentions import find_mentions
from .models import FileChange, Relationship, Review

JS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte", ".astro")
JVM = (".java", ".kt", ".scala")
C = (".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hh", ".m", ".mm")
STYLE = (".css", ".scss", ".sass", ".less")
# Written by tools, so the names inside say nothing about how people linked the files.
GENERATED = re.compile(
    r"(?:^|/)(?:package-lock\.json|pnpm-lock\.yaml|go\.sum)$|\.(?:lock|map|snap|svg)$|\.min\."
)

JS_IMPORT = re.compile(r"""(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*|\bimport\s+)["']([^"'\n]+)["']""")
PY_FROM = re.compile(r"^[ \t]*from\s+(\.*)([\w.]*)\s+import\s+(\([^)]*\)|[^\n#]+)", re.M)
PY_IMPORT = re.compile(r"^[ \t]*import\s+([\w., ]+)", re.M)
JVM_IMPORT = re.compile(r"^\s*import\s+(?:static\s+)?([\w.]+)", re.M)
GO_IMPORT = re.compile(r'^\s*(?:import\s+)?(?:[\w.]+\s+)?"([\w./~-]+)"\s*$', re.M)
RUST_IMPORT = re.compile(r"^\s*(?:pub(?:\([^)]*\))?\s+)?(mod|use)\s+([\w:]+)", re.M)
C_INCLUDE = re.compile(r'^\s*#\s*(?:include|import)\s+"([^"\n]+)"', re.M)
RUBY_IMPORT = re.compile(r"""^\s*require_relative\s+["']([^"'\n]+)["']""", re.M)
PHP_IMPORT = re.compile(r"^\s*use\s+([\w\\]+)", re.M)
STYLE_IMPORT = re.compile(r"""@(?:import|use|forward)\s+(?:url\()?["']([^"'\n]+)["']""")
TEST_NAME = re.compile(r"^test_|[._-](?:test|spec)$|(?<=[a-z0-9])Tests?$|(?<=[a-z0-9])Spec$")


def clean(parts: list[str]) -> str:
    """Join path parts, following '..' and skipping '.'."""
    out: list[str] = []
    for part in parts:
        if part == "..":
            if out:
                out.pop()
        elif part and part != ".":
            out.append(part)
    return "/".join(out)


class Resolver:
    """Turns an import written in one file into a repository path that really exists."""

    def __init__(self, paths: set[str]):
        self.paths = paths
        self.by_name: dict[str, list[str]] = defaultdict(list)
        self.by_folder: dict[str, list[str]] = defaultdict(list)
        for path in sorted(paths):
            self.by_name[path.rsplit("/", 1)[-1]].append(path)
            self.by_folder[path.rpartition("/")[0]].append(path)
        self.languages = {
            **dict.fromkeys(JS, self.script),
            **dict.fromkeys(JVM, self.jvm),
            **dict.fromkeys(C, self.include),
            **dict.fromkeys(STYLE, self.style),
            ".py": self.python,
            ".go": self.go,
            ".rs": self.rust,
            ".rb": self.ruby,
            ".php": self.php,
        }

    def imports(self, path: str, text: str) -> list[str]:
        """Repository files that this file imports, in the order they appear."""
        read = self.languages.get(PurePosixPath(path).suffix.lower())
        found = read(path, text) if read else []
        return [p for p in dict.fromkeys(found) if p != path]

    def first(self, *candidates: str) -> list[str]:
        return next(([c] for c in candidates if c in self.paths), [])

    def ending(self, suffix: str) -> list[str]:
        """The only path with this ending. Several matches would be a guess, so they give nothing."""
        name = suffix.rsplit("/", 1)[-1]
        found = [p for p in self.by_name.get(name, []) if p == suffix or p.endswith("/" + suffix)]
        return found if len(found) == 1 else []

    def script(self, path: str, text: str) -> list[str]:
        folder, found = path.split("/")[:-1], []
        for spec in JS_IMPORT.findall(text):
            spec = spec.split("?")[0]
            if spec.startswith("."):
                bases = [clean([*folder, *spec.split("/")])]
            elif spec.startswith(("@/", "~/")):
                # The usual alias for the source folder of the nearest package.
                roots = ["/".join(folder[:n]) for n in range(len(folder), -1, -1)]
                bases = [clean([root, src, spec[2:]]) for root in roots for src in ("src", "app", "")]
            else:
                continue
            candidates = []
            for base in bases:
                # TypeScript sources are often imported with their compiled ".js" name.
                stem = re.sub(r"\.[mc]?jsx?$", "", base)
                candidates += [base, *(stem + ext for ext in JS), *(f"{base}/index{ext}" for ext in JS)]
            found += self.first(*candidates)
        return found

    def python(self, path: str, text: str) -> list[str]:
        folder, found = path.split("/")[:-1], []
        plain = [
            name.split(" as ")[0].strip() for names in PY_IMPORT.findall(text) for name in names.split(",")
        ]
        for dots, module, names in [("", name, "") for name in plain] + PY_FROM.findall(text):
            root = folder[: len(folder) - len(dots) + 1] if dots else []
            package = [*root, *module.split(".")]
            files = []
            for name in names.strip("()").replace("\n", ",").split(","):
                name = name.split("#")[0].split(" as ")[0].strip()
                if name.isidentifier():
                    files += self.module(clean([*package, name]), relative=bool(dots))
            # "from api.services import collections" names a file; the package itself adds nothing.
            found += files or self.module(clean(package), relative=bool(dots))
        return found

    def module(self, base: str, *, relative: bool) -> list[str]:
        if not base:
            return []
        hit = self.first(f"{base}.py", f"{base}/__init__.py")
        # Packages often live under src/ or a service folder, so accept one unambiguous ending.
        if not hit and not relative and "/" in base:
            hit = self.ending(f"{base}.py") or self.ending(f"{base}/__init__.py")
        return hit

    def jvm(self, path: str, text: str) -> list[str]:
        names = [name.replace(".", "/") for name in JVM_IMPORT.findall(text)]
        return [p for name in names for ext in JVM for p in self.ending(name + ext)]

    def go(self, path: str, text: str) -> list[str]:
        found = []
        for name in GO_IMPORT.findall(text):
            # A Go import names a folder. Drop the module prefix until a folder matches.
            parts = name.split("/")
            folders = (self.by_folder.get("/".join(parts[n:])) for n in range(1, len(parts)))
            files = next((f for f in folders if f), [])
            found += [p for p in files if p.endswith(".go") and not p.endswith("_test.go")]
        return found

    def rust(self, path: str, text: str) -> list[str]:
        folder, stem, found = path.split("/")[:-1], PurePosixPath(path).stem, []
        own = folder if stem in ("mod", "lib", "main") else [*folder, stem]
        crate = folder[: folder.index("src") + 1] if "src" in folder else folder
        roots = {"crate": crate, "self": own, "super": own[:-1]}
        for keyword, name in RUST_IMPORT.findall(text):
            parts = [p for p in name.split("::") if p]
            if keyword == "use" and (not parts or parts[0] not in roots):
                continue
            root = own if keyword == "mod" else roots[parts.pop(0)]
            # The last names may be items inside the module, so shorten until a file matches.
            bases = [clean([*root, *parts[:size]]) for size in range(len(parts), 0, -1)]
            found += self.first(*(b + end for b in bases for end in (".rs", "/mod.rs")))
        return found

    def include(self, path: str, text: str) -> list[str]:
        folder, found = path.split("/")[:-1], []
        for name in C_INCLUDE.findall(text):
            parts = name.split("/")
            found += self.first(clean([*folder, *parts])) or self.ending(clean(parts))
        return found

    def ruby(self, path: str, text: str) -> list[str]:
        folder, found = path.split("/")[:-1], []
        for name in RUBY_IMPORT.findall(text):
            found += self.first(clean([*folder, *name.split("/")]).removesuffix(".rb") + ".rb")
        return found

    def php(self, path: str, text: str) -> list[str]:
        # The first name is the vendor namespace, which rarely matches a folder.
        parts = [name.strip("\\").split("\\") for name in PHP_IMPORT.findall(text)]
        return [p for names in parts for p in self.ending("/".join(names[1:] or names) + ".php")]

    def style(self, path: str, text: str) -> list[str]:
        folder, found = path.split("/")[:-1], []
        for name in STYLE_IMPORT.findall(text):
            base = clean([*folder, *name.split("/")])
            head, _, leaf = base.rpartition("/")
            partial = clean([head, f"_{leaf}"])
            found += self.first(base, *(b + ext for b in (base, partial) for ext in STYLE))
        return found


def side(patch: str | None, sign: str) -> str:
    """One side of a diff as plain text: '+' for the new file, '-' for the old one."""
    return "\n".join(line[1:] for line in (patch or "").split("\n") if line[:1] in (sign, " "))


def test_subject(path: str) -> str:
    """The name a test file is about: test_save.py and save.test.ts are both about 'save'."""
    stem = PurePosixPath(path).stem
    subject = TEST_NAME.sub("", stem)
    return subject.lower() if subject != stem else ""


def find_links(review: Review, sources: dict[str, str] | None = None) -> list[Relationship]:
    """Every link that starts at a changed file, strongest evidence first.

    An import that resolves to a real file is verified. Mentions work in any language, and test
    names fill the remaining gaps; both are marked inferred.
    """
    sources = sources or {}
    paths = {*review.tree, *(f.path for f in review.files)}
    resolver = Resolver(paths)
    links: dict[tuple[str, str], Relationship] = {}
    texts = {}
    for file in review.files:
        if file.status == "deleted":
            text, evidence = side(file.patch, "-"), "Import in the deleted file."
        elif file.path in sources:
            text, evidence = sources[file.path], "Import in the new version of the file."
        else:
            text, evidence = side(file.patch, "+"), "Import inside the diff."
        texts[file.path] = text
        for path in resolver.imports(file.path, text):
            links[(file.path, path)] = Relationship(
                source=file.path, target=path, label="imports", evidence=evidence, kind="verified"
            )
    readable = {path: text for path, text in texts.items() if not GENERATED.search(path)}
    for source, target, label, evidence in find_mentions(readable, paths):
        # An import already explains the pair, whichever file it starts from.
        if (source, target) not in links and (target, source) not in links:
            links[(source, target)] = Relationship(
                source=source, target=target, label=label, evidence=evidence, kind="inferred"
            )
    found = list(links.values())
    return found + named_tests(review.files, found)


def named_tests(files: list[FileChange], links: list[Relationship]) -> list[Relationship]:
    """Connect a test to the one changed file it is named after, when no import connects them."""
    changed = {f.path for f in files}
    linked = {link.source for link in links if link.target in changed}
    subjects: dict[str, list[str]] = defaultdict(list)
    for path in changed:
        if not test_subject(path):
            subjects[PurePosixPath(path).stem.lower()].append(path)
    found = []
    for path in sorted(changed - linked):
        matches = subjects.get(test_subject(path), [])
        if len(matches) == 1:
            evidence = "The test is named after this file."
            found.append(
                Relationship(
                    source=path, target=matches[0], label="tests", evidence=evidence, kind="inferred"
                )
            )
    return found


def change_graph(review: Review) -> dict:
    """The whole change as nodes and edges, without patch bodies. Small enough for a model."""
    # A described relationship replaces the plain import it explains.
    merged = {(e.source, e.target): e for e in [*review.links, *review.relationships]}
    changed = {f.path for f in review.files}
    uses, used_by = defaultdict(list), defaultdict(list)
    for source, target in merged:
        uses[source].append(target)
        used_by[target].append(source)
    return {
        "review_id": review.id,
        "nodes": [
            {
                "path": f.path,
                "status": f.status,
                "additions": f.additions,
                "deletions": f.deletions,
                "sections": [s.id for s in review.sections if f.path in s.files],
                "uses": uses[f.path],
                "used_by": used_by[f.path],
            }
            for f in review.files
        ],
        "unchanged_neighbours": sorted({path for pair in merged for path in pair} - changed),
        "edges": [
            {"source": e.source, "target": e.target, "label": e.label, "kind": e.kind}
            for e in merged.values()
        ],
        "unlinked": [f.path for f in review.files if not uses[f.path] and not used_by[f.path]],
    }

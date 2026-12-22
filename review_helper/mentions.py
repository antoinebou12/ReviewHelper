"""Links that work in any language: one changed file mentions something another one provides.

Three kinds of mention count: a path or file name, a distinctive name that exactly one changed file
defines, and an HTTP route that another file serves. Nothing here knows a language's import rules.
A name must be rare and distinctive to count, because a wrong link costs more trust than a missing one.
"""

import re
from collections import defaultdict

MAX_TEXT = 250_000
MAX_LINKS = 5

WORD = re.compile(r"[\w$-]{4,}")
TEST = re.compile(
    r"(?:^|[/._-])(?:tests?|specs?|__tests__|e2e|testing)(?:[/._-]|$)|[a-z0-9](?:Tests?|Spec)\.\w+$"
)
# A word that introduces a name, in most languages, schemas and infrastructure files.
DEFINES = re.compile(
    r"""\b(?:class|interface|struct|enum|union|trait|protocol|record|object|actor|contract|module
        |namespace|package|def|defp|defmodule|func|function|fun|fn|sub|proc|procedure|macro|type|typedef
        |message|service|rpc|input|mutation|fragment|table|view|trigger|sequence|index|model|component)
        \s+(?:if\s+not\s+exists\s+)?(?:\([^)\n]*\)\s*)?["'`\[]?(?:[\w$]+\.)*([A-Za-z_$][\w$]{3,})""",
    re.X | re.I,
)
# Values count only at the start of a line: indented ones are local to a function.
ASSIGNS = re.compile(
    r"^(?:export\s+|pub\s+|public\s+|static\s+)*(?:const|let|var|val|final)\s+(?:mut\s+)?([A-Za-z_$][\w$]{3,})",
    re.M,
)
CONSTANT = re.compile(r"^([A-Z][A-Z0-9]*_[A-Z0-9_]+)\s*(?::[^=\n]+)?=", re.M)
# "resource "aws_s3_bucket" "uploads"" and C-like "Task<User> LoadUser(int id) {".
BLOCK = re.compile(r'^\s*(?:resource|data|module|variable|output)\s+(?:"[^"]+"\s+)?"([\w-]{4,})"', re.M)
METHOD = re.compile(
    r"^[ \t]*(?:(?:public|private|protected|internal|static|async|override|virtual|final|inline|extern)\s+)+"
    r"[\w<>\[\],.?*& ]+?\s+\*?([A-Za-z_]\w{3,})\s*\(",
    re.M,
)
QUOTED = re.compile(r"""["'`]([^"'`\s]{2,200})["'`]""")
PATH = re.compile(r"[\w@.~-]*(?:/[\w@.~-]+)+|[\w-]+(?:\.[\w-]+)*\.[A-Za-z]\w{0,9}")
# A server registering a route, as opposed to a client calling one.
SERVES = re.compile(
    r"""(?:\b\w*(?:router|app|blueprint|mux|server|routes?|bp)\s*\.\s*
          (?:get|post|put|patch|delete|route|all|use|handle|handlefunc|websocket|map(?:get|post|put|delete))
        |@(?:get|post|put|patch|delete|request|route)(?:mapping)?|\[http(?:get|post|put|patch|delete)
        |\b(?:handlefunc|re_path|path))\s*\(\s*(?:\w+\s*=\s*)?["'`]([^"'`\n]+)["'`]""",
    re.X | re.I,
)
PLACEHOLDER = re.compile(r"\$?\{[^}]*\}|<[^>]*>|:\w+")

# Languages that share names with each other. Anything else, such as SQL, YAML or a template, fits them all.
FAMILY = {
    ext: family
    for family in (
        "js jsx ts tsx mjs cjs vue svelte astro",
        "java kt kts scala groovy",
        "c h cc cpp cxx hpp hh m mm swift",
        "cs fs vb",
        "py pyi",
        "ex exs erl",
        *("go", "rs", "rb", "php", "dart", "lua", "zig", "jl", "hs", "ml", "clj", "pl", "sh", "ps1"),
    )
    for ext in family.split()
}

# Names that look distinctive but mean something else in every project.
COMMON = frozenset(
    "props state error errors config options settings params result results response request context "
    "handler model models service client server string number boolean object array value values index "
    "main test tests setup teardown before after default export import module package public private "
    "application component controller repository manager factory builder provider helper helpers utils "
    "tostring hashcode equals getinstance constructor initialize render usestate useeffect usememo "
    "useref usecallback data item items name type types node event events user command environment "
    "connection session message status action update create".split()
)


Pair = tuple[str, str]


def compound(name: str) -> bool:
    """Names made of several words, such as saveBookmark, order_id or QueryStore."""
    core = name.strip("_$")
    return "_" in core or "-" in core or bool(re.search(r"[a-z0-9][A-Z]", core))


def distinctive(name: str, path: str) -> bool:
    """A single word such as Create says little, unless its file is named after it: Invoice in invoice.py."""
    if name.lower().strip("_$") in COMMON or name.startswith("__"):
        return False
    stem = path.rsplit("/", 1)[-1].split(".")[0].lower()
    return compound(name) or (name[0].isupper() and stem.removesuffix("s") == name.lower().removesuffix("s"))


def definitions(path: str, text: str) -> set[str]:
    found = {
        name for pattern in (DEFINES, ASSIGNS, CONSTANT, BLOCK, METHOD) for name in pattern.findall(text)
    }
    return {name for name in found if distinctive(name, path)}


def route(value: str) -> tuple[str, ...]:
    """'/api/orders/{id}?full=1' as ('api', 'orders', '*'), or nothing when it is not a route."""
    path = PLACEHOLDER.sub("*", re.sub(r"^https?://[^/]+", "", value)).split("?")[0].split("#")[0]
    parts = tuple("*" if "*" in part else part.lower() for part in path.split("/") if part)
    static = [part for part in parts if part != "*"]
    is_file = bool(parts) and bool(re.search(r"\.\w+$", parts[-1]))
    return parts if static and not is_file and max(map(len, static)) >= 4 else ()


def serves(text: str) -> set[tuple[str, ...]]:
    return {parts for value in SERVES.findall(text) if (parts := route(value))}


def calls(text: str) -> set[tuple[str, ...]]:
    return {parts for value in QUOTED.findall(text) if "/" in value and (parts := route(value))}


def related(first: str, second: str) -> bool:
    """Whether a name can mean the same thing in both files: Rust and Go code only meet through routes."""
    a, b = (FAMILY.get(path.rsplit(".", 1)[-1].lower()) for path in (first, second))
    return a is None or b is None or a == b


def stemmed(path: str) -> str:
    """The path without its extension."""
    folder, slash, name = path.rpartition("/")
    return folder + slash + (name.rsplit(".", 1)[0] or name)


class PathIndex:
    """Finds the changed file a written path refers to, with or without folders and extension."""

    def __init__(self, changed: list[str], paths: set[str]):
        self.changed = set(changed)
        self.names: dict[str, set[str]] = defaultdict(set)
        for path in paths:
            self.names[path.rsplit("/", 1)[-1]].add(path)
            self.names[stemmed(path).rsplit("/", 1)[-1]].add(path)

    def lookup(self, written: str) -> set[str]:
        ending = "/" + written
        return {
            path
            for path in self.names.get(written.rsplit("/", 1)[-1], ())
            # Without an extension, one word is not enough to name a file.
            if ("/" + path).endswith(ending) or ("/" in written and ("/" + stemmed(path)).endswith(ending))
        }

    def find(self, source: str, text: str) -> set[str]:
        folder = source.split("/")[:-1]
        found = set()
        for written in set(PATH.findall(text)):
            parts = [part for part in written.split("/") if part not in ("", ".", "@", "~")]
            if written.startswith("."):
                parts = [*folder, *parts]
            while ".." in parts:
                at = parts.index("..")
                del parts[max(at - 1, 0) : at + 1]
            # One file in the whole repository must fit, otherwise the mention is ambiguous.
            matches = self.lookup("/".join(parts))
            found |= matches if len(matches) == 1 else set()
        return (found & self.changed) - {source}


def shared_names(texts: dict[str, str]) -> dict[Pair, list[str]]:
    """Names that one file defines and another uses."""
    # Split on hyphens as well, so both "order-id" and the "Invoice" in "Invoice-list" are found.
    words = {
        path: {w for word in WORD.findall(text) for w in (word, *word.split("-"))}
        for path, text in texts.items()
    }
    owners: dict[str, list[str]] = defaultdict(list)
    for path, text in texts.items():
        for name in definitions(path, text):
            owners[name].append(path)
    # A name used nearly everywhere says little about any one pair of files.
    limit = max(6, len(texts) // 4)
    names: dict[Pair, list[str]] = defaultdict(list)
    for name, defined_in in owners.items():
        if len(defined_in) != 1:
            continue
        target = defined_in[0]
        users = [path for path in texts if path != target and name in words[path] and related(path, target)]
        if len(users) <= limit:
            for user in users:
                names[(user, target)].append(name)
    return names


def shared_routes(texts: dict[str, str]) -> dict[Pair, str]:
    """Routes that one file serves and another calls."""
    called = {path: calls(text) for path, text in texts.items()}
    routes: dict[Pair, str] = {}
    for target, text in texts.items():
        for served in serves(text):
            for source, used in called.items():
                # A server route is often mounted under a prefix, so compare the endings.
                if source != target and any(path[-len(served) :] == served for path in used):
                    routes[(source, target)] = "/" + "/".join(served)
    return routes


def strongest(found: dict[Pair, tuple[int, str, str]]) -> list[Pair]:
    """One direction per pair of files, and only the best few links of each file."""

    def rank(source: str, target: str) -> tuple[int, bool]:
        # When two files mention each other, the direction with more evidence wins, then the name.
        return found[(source, target)][0], source < target

    by_source: dict[str, list[Pair]] = defaultdict(list)
    for source, target in sorted(found):
        if (target, source) not in found or rank(source, target) > rank(target, source):
            by_source[source].append((source, target))
    return [
        pair
        for pairs in by_source.values()
        for pair in sorted(pairs, key=lambda pair: -found[pair][0])[:MAX_LINKS]
    ]


def find_mentions(texts: dict[str, str], paths: set[str]) -> list[tuple[str, str, str, str]]:
    """(source, target, label, evidence) for every mention between the given files."""
    texts = {path: text[:MAX_TEXT] for path, text in texts.items() if text.strip()}
    index = PathIndex(list(texts), paths)
    names, routes = shared_names(texts), shared_routes(texts)
    mentioned = {(source, target) for source, text in texts.items() for target in index.find(source, text)}

    found: dict[Pair, tuple[int, str, str]] = {}
    for pair in {*names, *routes, *mentioned}:
        if TEST.search(pair[1]) and not TEST.search(pair[0]) and pair not in mentioned:
            continue  # Tests use the code, never the other way round.
        used = sorted(names.get(pair, []), key=lambda name: (-len(name), name))
        score = len(used) + 3 * (pair in routes) + 4 * (pair in mentioned)
        if pair in routes:
            label, evidence = f"calls {routes[pair]}", "A route served by this file appears in the other."
        elif used:
            label = f"uses {used[0]}" + (f" and {len(used) - 1} more" if len(used) > 1 else "")
            evidence = f"Mentions {', '.join(used[:5])}, defined only in the linked file."
        else:
            label, evidence = "refers to", "Mentions the path or name of the linked file."
        found[pair] = (score, label[:100], evidence[:500])
    return [(*pair, *found[pair][1:]) for pair in strongest(found)]

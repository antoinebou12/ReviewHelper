"""Links between changed files: exact imports, mentions in any language, and the graph for agents."""

import pytest

from review_helper.demo import demo_review
from review_helper.graph import Resolver, change_graph, find_links, side
from review_helper.graph import test_subject as subject_of
from review_helper.models import FileChange, Relationship


def links(sources: dict[str, str]):
    """{(source, target): (label, kind)} for a review of these whole files."""
    files = [
        FileChange(path=path, status="modified", additions=1, patch="@@ -1 +1 @@\n+x") for path in sources
    ]
    review = demo_review().model_copy(update={"files": files, "tree": [], "links": []})
    return {(e.source, e.target): (e.label, e.kind) for e in find_links(review, sources)}


TREE = {
    "web/src/b.ts",
    "web/src/lib/index.ts",
    "svc/api/models.py",
    "svc/core/db.py",
    "src/main/java/com/acme/Order.java",
    "internal/store/db.go",
    "internal/store/db_test.go",
    "src/store.rs",
    "src/util/mod.rs",
    "lib/a.h",
    "include/net/tcp.h",
    "models/user.rb",
    "app/Models/User.php",
    "css/_tokens.scss",
}


@pytest.mark.parametrize(
    ("path", "text", "expected"),
    [
        ("web/src/a.ts", 'import { b } from "./b.js";', ["web/src/b.ts"]),
        ("web/src/a.ts", 'import x from "@/lib";\nimport "react";', ["web/src/lib/index.ts"]),
        ("svc/api/a.py", "from .models import (\n  Order,  # row\n  User as U,\n)", ["svc/api/models.py"]),
        ("svc/api/a.py", "from ..core import db\nimport os", ["svc/core/db.py"]),
        ("svc/job.py", "import api.models as m", ["svc/api/models.py"]),
        ("src/main/java/x/A.java", "import com.acme.Order;", ["src/main/java/com/acme/Order.java"]),
        ("cmd/main.go", 'import (\n\t"fmt"\n\tst "x.com/app/internal/store"\n)', ["internal/store/db.go"]),
        ("src/lib.rs", "pub mod store;\nuse crate::store::Db;\nuse std::fs;", ["src/store.rs"]),
        ("src/store.rs", "use super::util::x;", ["src/util/mod.rs"]),
        ("lib/a.c", '#include "a.h"\n#include "net/tcp.h"', ["lib/a.h", "include/net/tcp.h"]),
        ("lib/a.rb", 'require_relative "../models/user"', ["models/user.rb"]),
        ("lib/A.php", r"use App\Models\User;", ["app/Models/User.php"]),
        ("css/a.scss", '@use "tokens";', ["css/_tokens.scss"]),
        ("notes.txt", 'import "./b"', []),
    ],
)
def test_imports_resolve_to_real_files(path, text, expected):
    assert Resolver(TREE).imports(path, text) == expected


def test_an_ambiguous_import_gives_no_link():
    assert Resolver({"a/x/Order.java", "b/x/Order.java"}).imports("c/B.java", "import x.Order;") == []


@pytest.mark.parametrize(
    ("sources", "pair", "label"),
    [
        # Languages without import rules: the name is enough.
        (
            {"lib/invoice_mailer.ex": "defmodule InvoiceMailer do", "lib/job.ex": "InvoiceMailer.send(id)"},
            ("lib/job.ex", "lib/invoice_mailer.ex"),
            "uses InvoiceMailer",
        ),
        (
            {"A.cs": "class OrderQueue {}\nclass OrderLine {}", "B.cs": "new OrderQueue(OrderLine.Empty)"},
            ("B.cs", "A.cs"),
            "uses OrderQueue and 1 more",
        ),
        # Across languages: a table, a route, a path and a file name.
        (
            {
                "db/001.sql": "CREATE TABLE IF NOT EXISTS order_lines (id int);",
                "api/q.py": "FROM order_lines",
            },
            ("api/q.py", "db/001.sql"),
            "uses order_lines",
        ),
        (
            {"api/r.py": '@router.get("/orders/{id}")', "web/o.ts": "fetch(`/api/orders/${id}?full=1`)"},
            ("web/o.ts", "api/r.py"),
            "calls /orders/*",
        ),
        (
            {"deploy/app.yml": "src: ../scripts/start.sh", "scripts/start.sh": "echo"},
            ("deploy/app.yml", "scripts/start.sh"),
            "refers to",
        ),
        ({"Dockerfile": "COPY uv.toml .", "uv.toml": "x"}, ("Dockerfile", "uv.toml"), "refers to"),
        (
            {"main.tf": 'resource "aws_s3_bucket" "upload_files" {}', "iam.tf": "aws_s3_bucket.upload_files"},
            ("iam.tf", "main.tf"),
            "uses upload_files",
        ),
        # A single word counts when the file is named after it.
        (
            {"models/invoice.py": "class Invoice:", "views/pay.html": "{{ Invoice }}"},
            ("views/pay.html", "models/invoice.py"),
            "uses Invoice",
        ),
    ],
)
def test_mentions_link_files_in_any_language(sources, pair, label):
    assert links(sources) == {pair: (label, "inferred")}


@pytest.mark.parametrize(
    "sources",
    [
        # Common and one-word names mean something different in every file.
        {"a.cs": "class Create {}\nclass Apply {}", "b.cs": "Create(); Apply();"},
        {"settings.py": "class Settings:", "b.py": "Settings()"},
        # Defined twice, so the mention could mean either one.
        {"a.py": "def load_orders():", "b.py": "def load_orders():", "c.py": "load_orders()"},
        # Unrelated languages reuse the same names by chance.
        {"a.rs": "fn update_command() {}", "b.ex": "update_command"},
        # The code does not use its tests.
        {"tests/test_a.py": "def make_order():", "b.py": "make_order()"},
        # A route needs a real word, and a bare word is not a file.
        {"a.py": '@app.get("/{id}")', "b.ts": '"/12"'},
        {"src/store.py": "x", "b.md": "Open the store."},
        {"x/conf.yml": "a", "y/conf.yml": "b", "c.md": "see conf.yml"},
    ],
)
def test_weak_or_ambiguous_mentions_are_ignored(sources):
    assert links(sources) == {}


def test_a_name_used_almost_everywhere_is_ignored():
    users = {f"u{n}.py": "log_event()" for n in range(8)}
    assert links({"log.py": "def log_event():", **users}) == {}


def test_two_files_that_mention_each_other_get_one_link():
    found = links(
        {
            "a.cs": "class OrderQueue {}\nPayLine PayTotal",
            "b.cs": "class PayLine {}\nclass PayTotal {}\nOrderQueue",
        }
    )
    assert found == {("a.cs", "b.cs"): ("uses PayTotal and 1 more", "inferred")}


def test_an_import_beats_a_mention_and_generated_files_are_skipped():
    found = links(
        {
            "a.py": "from b import load_orders\nload_orders()",
            "b.py": "def load_orders(): ...",
            "package-lock.json": '"load_orders"',
        }
    )
    assert found == {("a.py", "b.py"): ("imports", "verified")}


def test_a_test_is_linked_by_its_name_when_nothing_else_connects_it():
    assert links({"src/total.js": "x", "test/total.spec.js": "y"}) == {
        ("test/total.spec.js", "src/total.js"): ("tests", "inferred")
    }
    assert subject_of("OrderTest.java") == "order"
    assert subject_of("latest.py") == ""


def test_links_use_the_patch_when_the_file_is_not_available():
    review = demo_review()
    review.files = [
        FileChange(path="a.py", status="modified", patch="@@ -1 +1 @@\n-import old\n+import new"),
        FileChange(path="gone.py", status="deleted", patch="@@ -1 +0,0 @@\n-import old"),
    ]
    review.tree = ["old.py", "new.py"]
    assert [(e.source, e.target) for e in find_links(review)] == [("a.py", "new.py"), ("gone.py", "old.py")]
    assert side(None, "+") == ""


def test_change_graph_describes_every_file_without_patches(client):
    review = demo_review()
    first = review.links[0]
    review.relationships = [
        Relationship(source=first.source, target=first.target, label="described", evidence="x")
    ]
    graph = change_graph(review)
    assert {n["path"] for n in graph["nodes"]} == {f.path for f in review.files}
    assert graph["edges"][0]["label"] == "described"
    assert len(graph["edges"]) == len(review.links)
    routes = next(n for n in graph["nodes"] if n["path"] == "api/routes/collections.py")
    assert "web/hooks/useCollections.ts" in routes["used_by"]
    assert "patch" not in str(graph)
    served = client.get("/api/reviews/demo/graph").json()
    assert {n["path"] for n in served["nodes"]} == {n["path"] for n in graph["nodes"]}
    assert client.get("/api/reviews/missing/graph").status_code == 404

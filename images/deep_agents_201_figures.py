"""Diagrams for the Module 4 Deep Agents 201 notebooks (plain SVG, no dependencies).

Run from the repo root:
    uv run python images/deep_agents_201_figures.py

Writes:
    images/deep_agents_201_section2_flow.svg   the Section 2 notebook flow, by harness layer
    images/deep_agents_201_section3_flow.svg   the Section 3 notebook flow
    images/deep_support_backend_routes.svg     where the CompositeBackend is built and where each path goes
"""
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).parent
FONT = "Helvetica, Arial, sans-serif"
MONO = "Menlo, Consolas, monospace"
INK = "#1b1b1b"
GREY = "#555"
LAYER = {  # stroke, fill
    "delegation": ("#2f9e44", "#ebfbee"),
    "context": ("#1c7ed6", "#e7f5ff"),
    "memory": ("#7048e8", "#f3f0ff"),
    "steering": ("#e8590c", "#fff4e6"),
    "model": ("#c2255c", "#fff0f6"),
    "all": ("#495057", "#f1f3f5"),
    "lab": ("#495057", "#ffffff"),
}


def svg(w, h, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" '
            f'font-family="{FONT}">\n<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" '
            f'markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{INK}"/></marker></defs>\n'
            f'<rect width="{w}" height="{h}" fill="#ffffff"/>\n{body}</svg>\n')


def rect(x, y, w, h, stroke=INK, fill="#fff", dash=False, sw=2):
    d = ' stroke-dasharray="6 5"' if dash else ""
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>\n'


def text(x, y, s, size=15, color=INK, weight="normal", anchor="middle", mono=False):
    fam = f' font-family="{MONO}"' if mono else ""
    return (f'<text x="{x}" y="{y}" font-size="{size}" fill="{color}" font-weight="{weight}" '
            f'text-anchor="{anchor}"{fam}>{escape(s)}</text>\n')


def arrow(x1, y1, x2, y2, label=None):
    out = f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{INK}" stroke-width="1.8" marker-end="url(#a)"/>\n'
    if label:
        out += text((x1 + x2) / 2, (y1 + y2) / 2 - 8, label, 12, GREY, mono=True)
    return out


def legend(x, y, keys):
    out = ""
    for k, name in keys:
        stroke, fill = LAYER[k]
        out += rect(x, y, 18, 18, stroke, fill, sw=2) + text(x + 26, y + 14, name, 13, GREY, anchor="start")
        x += 26 + 8 * len(name) + 40
    return out


def flow(title, subtitle, steps, legend_keys, w=1500):
    """steps: (number, title, detail, layer, dashed). Two rows if more than 5 steps."""
    per_row = 5 if len(steps) > 5 else len(steps)
    bw, bh, gap = 250, 140, 40
    rows = [steps[i:i + per_row] for i in range(0, len(steps), per_row)]
    h = 130 + len(rows) * (bh + 70) + 30
    body = text(40, 48, title, 24, weight="bold", anchor="start")
    body += text(40, 76, subtitle, 15, GREY, anchor="start")
    y = 110
    for r, row in enumerate(rows):
        x = 40
        for i, (num, name, detail, layer, dashed) in enumerate(row):
            stroke, fill = LAYER[layer]
            body += rect(x, y, bw, bh, stroke, fill, dash=dashed)
            body += text(x + 16, y + 30, num, 14, stroke, "bold", "start")
            lines = name.split("\n")
            for j, line in enumerate(lines):
                body += text(x + bw / 2, y + 55 + 20 * j, line, 16, INK, "bold")
            for j, line in enumerate(detail.split("\n")):
                body += text(x + bw / 2, y + 68 + 20 * len(lines) + 17 * j, line, 12.5, GREY)
            if i < len(row) - 1:
                body += arrow(x + bw, y + bh / 2, x + bw + gap, y + bh / 2)
            x += bw + gap
        if r < len(rows) - 1:  # wrap arrow down to the next row
            last_x = 40 + (len(row) - 1) * (bw + gap) + bw / 2
            body += (f'<path d="M{last_x},{y + bh} L{last_x},{y + bh + 35} L{40 + bw / 2},{y + bh + 35} '
                     f'L{40 + bw / 2},{y + bh + 68}" fill="none" stroke="{INK}" stroke-width="1.8" marker-end="url(#a)"/>\n')
        y += bh + 70
    body += legend(40, h - 40, legend_keys)
    return svg(w, h, body)


S2 = flow(
    "Section 2: Harness engineering",
    "One agent throughout: create_deep_support_agent() in agents/deep_support_agent.py. Each part changes one piece of its harness.",
    [
        ("1", "Same job,\nnew harness", "Module 1 supervisor as a\ndeep agent with 2 subagents", "delegation", False),
        ("2", "Context\nengineering", "AGENTS.md always, skills on\ndemand, memory when read", "context", False),
        ("3", "Memory\narchitecture", "CompositeBackend: who owns\neach file, per customer", "memory", False),
        ("4", "Context\nquarantine", "Subagents keep lookups out\nof the main context", "context", False),
        ("5", "Custom\nmiddleware", "Verified identity, PII,\ncustomer-scope guard", "steering", False),
        ("6", "Human-in-\nthe-loop", "Refunds pause for\napproval", "steering", False),
        ("7", "Read-only\norg assets", "Permissions: deny writes to\n/harness/ and customer skills", "memory", False),
    ],
    [("delegation", "Delegation"), ("context", "Context management"), ("memory", "Memory architecture"),
     ("steering", "Steering and guardrails")],
)

S3 = flow(
    "Section 3: Orchestration and verification",
    "The same support agent works a 12-ticket inbox. Dashed boxes are optional (stretch and bonus).",
    [
        ("1", "The support\ninbox", "12 tickets from the\nModule 2 dataset", "lab", False),
        ("2", "Async\nsubagents", "Price research runs in the\nbackground on Agent Server", "delegation", False),
        ("3", "Verification\nloop", "RubricMiddleware grades\nand the agent revises", "steering", False),
        ("4", "Multi-model\nharness", "Big model plans, small\nmodel runs specialists", "model", False),
        ("5", "Loop\nengineering", "Agent, verification, event\nand hill-climbing loops", "all", False),
        ("A", "Dynamic\nsubagents", "Orchestration as code\nin the interpreter", "delegation", True),
        ("B", "Interpreter\nsubagent", "Many tool calls in one\nscript", "delegation", True),
        ("C", "Measure\nmulti-model", "Tokens and time, single\nvs multi-model", "model", True),
        ("Bonus", "Decision\nmodel (Jev)", "Routing and a tool-safety\ngate. Off by default", "steering", True),
    ],
    [("delegation", "Delegation"), ("steering", "Steering and verification"), ("model", "Model"), ("all", "All layers")],
)


def routes():
    w, h = 1500, 680
    b = text(40, 48, "Where the CompositeBackend runs", 24, weight="bold", anchor="start")
    b += text(40, 76, "You don't build it in the notebook. create_deep_support_agent() builds it once; "
                      "every file tool call is routed by path prefix at run time.", 15, GREY, anchor="start")
    # 1. the app
    b += rect(40, 140, 260, 170, LAYER["context"][0], LAYER["context"][1])
    b += text(170, 172, "Your application", 17, weight="bold")
    b += text(170, 200, "verifies the customer, then", 13, GREY)
    b += text(170, 226, "agent.invoke(", 13, mono=True)
    b += text(170, 246, "  {...}, config,", 13, mono=True)
    b += text(170, 266, "  context=SupportContext(", 13, mono=True)
    b += text(170, 286, "    customer_id=\"CUST-003\"))", 13, mono=True)
    b += arrow(300, 225, 370, 225, "invoke")
    # 2. the factory
    s, f = LAYER["steering"]
    b += rect(370, 110, 430, 260, s, f)
    b += text(585, 142, "create_deep_support_agent()", 17, weight="bold", mono=True)
    b += text(585, 166, "agents/deep_support_agent.py", 13, GREY, mono=True)
    b += rect(395, 186, 380, 72, s, "#ffffff", sw=1.5)
    b += text(585, 212, "built once, when the agent is created:", 13, GREY)
    b += text(585, 238, "CompositeBackend(default, routes)", 13, mono=True)
    b += rect(395, 274, 380, 78, s, "#ffffff", sw=1.5)
    b += text(585, 298, "runs on every file tool call:", 13, GREY)
    b += text(585, 322, "read_file(\"/memories/preferences.md\")", 12, mono=True)
    b += text(585, 342, "prefix picks the route; namespace from context", 12, GREY)
    # 3. routes
    rows = [
        ("/harness/", "FilesystemBackend", "agents/deep_support/ on disk", "AGENTS.md, skills. Read-only (part 7)", "memory"),
        ("/memories/", "StoreBackend", "(\"techhub\", customer_id, \"memories\")", "Notes about one customer. Writable", "memory"),
        ("/customer-skills/", "StoreBackend", "(\"techhub\", customer_id, \"skills\")", "Provisioned by the app. Read-only", "memory"),
        ("everything else", "StateBackend", "this thread's checkpoint", "Scratch files, this conversation only", "lab"),
    ]
    y = 110
    for prefix, backend, where, note, layer in rows:
        st, fi = LAYER[layer]
        b += arrow(800, 240, 880, y + 50)
        b += rect(880, y, 580, 100, st, fi)
        b += text(900, y + 30, prefix, 15, st, "bold", "start", mono=True)
        b += text(1100, y + 30, backend, 15, INK, "bold", "start")
        b += text(900, y + 58, where, 13, INK, anchor="start", mono=True)
        b += text(900, y + 82, note, 13, GREY, anchor="start")
        y += 118
    b += text(40, h - 70, "In the notebook the store is an InMemoryStore you pass in; deployed, it is the platform store "
                          "and the checkpointer is managed for you.", 14, GREY, anchor="start")
    b += text(40, h - 44, "The model only ever supplies a path. It can't choose the namespace, so one customer can't "
                          "reach another customer's files. No verified customer: files stay in this thread.", 14, GREY, anchor="start")
    return svg(w, h, b)


for name, content in [("deep_agents_201_section2_flow.svg", S2), ("deep_agents_201_section3_flow.svg", S3),
                      ("deep_support_backend_routes.svg", routes())]:
    (HERE / name).write_text(content)
    print("wrote", HERE / name)

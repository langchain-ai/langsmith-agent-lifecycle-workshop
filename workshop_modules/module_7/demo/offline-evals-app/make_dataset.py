"""Create the TechHub dataset the offline evals app runs against, and check one row end to end.

Each row: inputs {question, customer_id}, outputs {expected}. customer_id is looked up from the
email in the question, the way sign-in would; questions with no email use CUST-003.
Run from the repo root:  uv run python workshop_modules/module_7/demo/offline-evals-app/make_dataset.py [--check]
"""
import json, os, re, sqlite3, sys, urllib.request
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(".env", override=True)
from langsmith import Client  # noqa: E402

NAME = "techhub-offline-evals-app-demo"
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
db = sqlite3.connect("data/structured/techhub.db")


def customer_id_for(q: str) -> str:
    m = EMAIL.search(q)
    row = m and db.execute("SELECT customer_id FROM customers WHERE email = ?", (m.group(0),)).fetchone()
    return row[0] if row else "CUST-003"


rows = [
    {"inputs": {"question": x["inputs"]["question"], "customer_id": customer_id_for(x["inputs"]["question"])},
     "outputs": {"expected": x["outputs"]["answer"]}, "metadata": x.get("metadata", {})}
    for x in json.load(open("workshop_modules/module_5/baseline_dataset.json"))
]

if "--check" in sys.argv:
    # Same fill and pick the app's sandbox runner uses (src/lib/runner.ts).
    tpl = Path(__file__).with_name("endpoint_body.json").read_text()
    def fill(t, v):
        return re.sub(r"\{\{([^}]+)\}\}", lambda m: json.dumps(str(v.get(m.group(1).strip(), "")))[1:-1], t)
    def pick(o, path):
        for p in path.split("."):
            o = o[int(p)] if isinstance(o, list) else o.get(p)
        return o
    r = rows[7]  # policy question
    v = {**r["inputs"], "input": r["inputs"]["question"]}
    req = urllib.request.Request(os.environ["MDA_DEPLOYMENT_URL"].rstrip("/") + "/runs/wait", data=fill(tpl, v).encode(),
                                 headers={"X-Api-Key": os.environ["LANGSMITH_API_KEY"], "Content-Type": "application/json"}, method="POST")
    out = pick(json.load(urllib.request.urlopen(req, timeout=180)), "messages.-1.content.0.text")
    print("output:", out[:200], "\nexpected:", r["outputs"]["expected"][:200])
    sys.exit()

c = Client()

# Existing answers: the Module 5 golden set already holds an agent answer per question.
EXISTING = "techhub-existing-answers-demo"
if not c.has_dataset(dataset_name=EXISTING):
    gold = json.load(open("workshop_modules/module_5/golden_set.json"))
    ds = c.create_dataset(EXISTING, description="TechHub questions with an agent answer already captured (Module 5 golden set), for scoring without calling an agent.")
    c.create_examples(dataset_id=ds.id, examples=[
        {"inputs": {"question": g["question"], "answer": g["output"]}, "outputs": {"expected": g["reference"]}, "metadata": {"bucket": g.get("bucket"), "id": g.get("id")}}
        for g in gold
    ])
    print(f"created {EXISTING} with {len(gold)} examples")

if c.has_dataset(dataset_name=NAME):
    print(f"{NAME} already exists; left as is")
else:
    ds = c.create_dataset(NAME, description="TechHub questions for the offline-evals custom app demo (synthetic data).")
    c.create_examples(dataset_id=ds.id, examples=rows)
    print(f"created {NAME} with {len(rows)} examples")

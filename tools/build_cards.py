"""Turn content/lessons.txt and content/cases.txt into public/data/lessons.json.

Usage:  python tools/build_cards.py

The card format is explained at the top of each content file.
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
errors = []


def parse(name, head_fields):
    """Read a card file. Returns a list of groups (modules or cases), each with cards."""
    groups, card = [], None
    path = os.path.join(ROOT, "content", name)
    with open(path, encoding="utf-8") as fh:
        for n, raw in enumerate(fh, 1):
            line = raw.strip()
            where = f"content/{name}:{n}"
            if not line:
                card = None
            elif line.startswith("## "):
                parts = [p.strip() for p in line[3:].split("|")]
                if len(parts) != len(head_fields):
                    errors.append(f"{where}: expected '## " + " | ".join(head_fields) + "'")
                    continue
                groups.append(dict(zip(head_fields, parts), cards=[]))
            elif line.startswith("#"):
                continue
            elif line.startswith("@"):
                if not groups:
                    errors.append(f"{where}: a card before the first '## ' heading")
                    continue
                vs = line.startswith("@vs ")
                group = groups[-1]
                card = {"id": f"{name[0]}{len(groups)}-{len(group['cards']) + 1}", "title": line[4 if vs else 1:].strip()}
                if vs:
                    card["sides"] = []
                group["cards"].append(card)
            elif card is None:
                errors.append(f"{where}: text outside a card")
            elif "sides" in card and line[:1] in "ABC" and line[1:].lstrip().startswith("|"):
                parts = [p.strip() for p in line.split("|")]
                if len(parts) != 3:
                    errors.append(f"{where}: expected 'A | emoji Name | text'")
                else:
                    card["sides"].append({"name": parts[1], "text": parts[2]})
            elif line.startswith("= "):
                card["sum"] = line[2:]
            elif line.startswith("! "):
                card["key"] = line[2:]
            elif line.startswith("> "):
                card["example"] = line[2:]
            elif line.startswith("? "):
                parts = [p.strip() for p in line[2:].split("|")]
                if len(parts) < 3:
                    errors.append(f"{where}: expected '? question | right answer | wrong answer | ...'")
                else:
                    card["quiz"] = {"q": parts[0], "answers": parts[1:]}  # the first answer is the right one
            else:
                card["text"] = (card.get("text", "") + " " + line).strip()
    for g in groups:
        for c in g["cards"]:
            if "sides" in c and len(c["sides"]) < 2:
                errors.append(f"content/{name}: comparison card '{c['title']}' needs at least two sides")
            if "sides" not in c and not c.get("text"):
                errors.append(f"content/{name}: card '{c['title']}' has no text")
    return groups


modules = parse("lessons.txt", ["title", "emoji", "goal"])
cases = parse("cases.txt", ["title", "emoji", "kind", "years"])
if errors:
    sys.exit("\n".join(errors))

out = os.path.join(ROOT, "public", "data")
os.makedirs(out, exist_ok=True)
with open(os.path.join(out, "lessons.json"), "w", encoding="utf-8") as fh:
    json.dump({"modules": modules, "cases": cases}, fh, ensure_ascii=False, separators=(",", ":"))
print(f"{len(modules)} modules, {sum(len(m['cards']) for m in modules)} lesson cards, {len(cases)} case studies")

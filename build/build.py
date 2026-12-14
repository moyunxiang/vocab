"""Build the static data for moyunxiang.com/vocab.

Inputs (raw/ is never modified by this script):
  raw/ecdict.csv                      ECDICT (MIT) — phonetics, Chinese glosses, exam tags, frequency, inflections
  raw/nltk_data/corpora/wordnet.zip   WordNet 3.0 — synonyms, antonyms, example sentences
  data/awl.json                       Coxhead Academic Word List headwords -> sublist
  data/roots.yaml                     hand-written prefix / root / suffix table

Outputs (docs/data/, regenerated every run):
  lists.json            list metadata + counts
  lists/<id>.json       [[word, short_zh, rank], ...] ordered by frequency
  words/<xx>.json       {word: detail} sharded by the first two letters
  roots.json            {key: {type, forms, en, zh, words:[...]}}
  forms.json            {inflected form: lemma} for highlighting
  zh.json               [[word, short_zh], ...] for Chinese reverse lookup

Usage:  uv run python build/build.py
"""
from __future__ import annotations

import csv
import json
import os
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "raw"
OUT = ROOT / "docs" / "data"
os.environ.setdefault("NLTK_DATA", str(RAW / "nltk_data"))

from nltk.corpus import wordnet as wn  # noqa: E402  (needs NLTK_DATA first)

LISTS = [
    # id, label, ECDICT tag (None = custom)
    ("cet4", "CET-4 四级", "cet4"),
    ("cet6", "CET-6 六级", "cet6"),
    ("ielts", "IELTS 雅思", "ielts"),
    ("toefl", "TOEFL 托福", "toefl"),
    ("gre", "GRE", "gre"),
    ("awl", "学术词汇 AWL", None),
]
WORD_RE = re.compile(r"^[a-z][a-z\-]*[a-z]$")


# ───────────────────────── ECDICT ─────────────────────────
def load_ecdict(need_lower: set[str] = frozenset()) -> dict[str, dict]:
    """Lower-case single words; `need_lower` words may come from a capitalised entry (e.g. CORE)."""
    rows, alt = {}, {}
    with open(RAW / "ecdict.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            w = r["word"]
            if w != w.lower():
                if w.lower() in need_lower:
                    alt[w.lower()] = {**r, "word": w.lower()}
                continue
            if WORD_RE.match(w):
                rows[w] = r
    for w, r in alt.items():
        rows.setdefault(w, r)
    return rows


def rank_of(r: dict) -> int:
    frq, bnc = int(r["frq"] or 0), int(r["bnc"] or 0)
    if frq > 0:
        return frq
    if bnc > 0:
        return bnc + 5000
    return 99999


def parse_exchange(s: str) -> dict[str, str]:
    out = {}
    for part in (s or "").split("/"):
        if ":" in part:
            k, v = part.split(":", 1)
            out[k] = v
    return out


POS_RE = re.compile(r"^(n|v|vt|vi|a|adj|adv|ad|prep|conj|pron|num|int|interj|art|aux|abbr|pl|phr)\.\s*")


def clean_zh(translation: str) -> list[str]:
    """ECDICT translation -> list of lines like 'v. 放弃；抛弃', dropping web/proper-noun noise."""
    lines = []
    for ln in translation.replace("\\n", "\n").split("\n"):
        ln = ln.strip()
        if not ln or ln.startswith("[网络]") or ln.startswith("[人名]") or ln.startswith("[地名]"):
            continue
        ln = re.sub(r"\[[^\]]*\]\s*", "", ln) if not POS_RE.match(ln) else ln
        lines.append(ln)
    return lines[:5]


def short_zh(lines: list[str]) -> str:
    if not lines:
        return ""
    first = lines[0]
    m = POS_RE.match(first)
    pos = m.group(0).strip() if m else ""
    body = first[m.end():] if m else first
    senses = [s.strip() for s in re.split(r"[；;]", body) if s.strip()][:3]
    s = (pos + " " if pos else "") + "；".join(senses)
    if len(lines) > 1:
        m2 = POS_RE.match(lines[1])
        if m2 and m2.group(0).strip() != pos:
            b2 = [x.strip() for x in re.split(r"[；;]", lines[1][m2.end():]) if x.strip()][:2]
            s += "  " + m2.group(0).strip() + " " + "；".join(b2)
    return s[:60]


# ───────────────────────── roots ─────────────────────────
VOWELS = set("aeiou")


def load_roots():
    data = yaml.safe_load(open(ROOT / "data" / "roots.yaml", encoding="utf-8"))
    entries = {}  # key -> meta
    forms: dict[str, list[tuple[str, str]]] = defaultdict(list)  # form -> [(type, key)]
    for section, typ in (("prefixes", "p"), ("roots", "r"), ("suffixes", "s")):
        for keys, (en, zh, ex) in data[section].items():
            fs = keys.split("|")
            key = f"{typ}:{fs[0]}" if f"{typ}:{fs[0]}" not in entries else f"{typ}:{keys}"
            entries[key] = {"type": typ, "forms": fs, "en": en, "zh": zh, "ex": str(ex).split()}
            for f_ in fs:
                forms[f_].append((typ, key))
    return entries, forms


PREFIX_PHASE = {0: 5, 5: 6}  # stage after taking a prefix: 0 -> 5 -> 6 (at most two prefixes)
START_ONLY_PREFIXES = {"a", "an", "e", "un"}
# endings that make "common word + ending" safe even without a WordNet derivation link
PRODUCTIVE_PREFIXES = {"un", "re", "dis", "mis", "non", "over", "under", "pre", "inter", "sub", "super", "trans", "out",
                       "anti", "counter", "en", "in", "im", "il", "ir", "multi", "semi", "post", "fore", "mal",
                       "micro", "auto", "co", "self", "ultra", "hyper", "tele", "bi", "tri", "uni", "mono"}
PRODUCTIVE_ENDINGS = {"ful", "fully", "less", "lessly", "lessness", "ness", "ment", "ments", "ly", "able", "ably",
                      "ity", "ize", "ise", "ization", "ism", "ist", "ship", "hood", "ous", "ously", "ation"}


class Segmenter:
    """Rule-based morpheme segmentation: prefix{0,2} (root{1,2} | base word) suffix*.

    Precision over recall: a word is only segmented when the whole word is covered and at
    least one real root or a related base word is found. Glue: one linking vowel after a
    root, and a dropped final 'e' (roots / suffixes / base words) before a vowel.
    Stages: 0/5/6 = prefix phase (0/1/2 prefixes taken), 1 = right after a root,
    -1 = linking vowel, 2 = suffixes only.
    """

    def __init__(self, entries, forms, strict_base: set[str]):
        self.entries, self.forms, self.strict_base = entries, forms, strict_base
        self.maxlen = max(len(f) for f in forms)

    def segment(self, w: str, related: set[str]):
        self.w, self.related, self.memo = w, related, {}
        res = self._best(0, 0)
        if res is None:
            return None
        segs = res[1]
        kinds = [s[1] for s in segs if s[1] != "link"]
        if len(kinds) < 2 or not any(k in ("r", "w") for k in kinds):
            return None
        roots = [s for s in segs if s[1] == "r"]
        if roots and all(len(s[0]) < 3 for s in roots):
            return None
        return segs

    def _best(self, i: int, stage: int):
        key = (i, stage)
        if key not in self.memo:
            self.memo[key] = None
            self.memo[key] = self._compute(i, stage)
        return self.memo[key]

    def _compute(self, i: int, stage: int):
        w, n = self.w, len(self.w)
        if stage == -1:
            rest = self._best(i + 1, 1) if i < n else None
            return None if rest is None else (rest[0] - 1.5, ((w[i], "link", ""),) + rest[1])
        if i == n:
            return (0.0, ()) if stage in (1, 2) else None
        best = None

        def consider(score, seg, j, nstage):
            nonlocal best
            rest = self._best(j, nstage)
            if rest is not None:
                cand = (score + rest[0], (seg,) + rest[1])
                if best is None or cand[0] > best[0]:
                    best = cand

        for L in range(1, min(self.maxlen, n - i) + 1):
            frag = w[i:i + L]
            for typ, key in self.forms.get(frag, ()):
                self._try(typ, key, frag, i, L, stage, consider)
            if i + L < n and w[i + L] in VOWELS:  # dropped final 'e' (not for prefixes)
                for typ, key in self.forms.get(frag + "e", ()):
                    if typ != "p":
                        self._try(typ, key, frag, i, L, stage, consider)
        if stage in (0, 5, 6):  # a related / common base word as the core
            for L in range(3, n - i + 1):
                frag = w[i:i + L]
                cands = [frag]
                if frag.endswith("i"):
                    cands.append(frag[:-1] + "y")
                if i + L < n and w[i + L] in VOWELS:
                    cands.append(frag + "e")
                for c in cands:
                    if c == w:
                        continue
                    if c in self.related:
                        ok = True
                    elif c in self.strict_base and L >= 4:
                        ok = (w[:i] in PRODUCTIVE_PREFIXES) if i > 0 else (w[i + L:] in PRODUCTIVE_ENDINGS)
                    else:
                        ok = False
                    if ok:
                        consider(L * 1.6 - 2.0, (frag, "w", c), i + L, 2)
        return best

    def _try(self, typ, key, frag, i, L, stage, consider):
        n = len(self.w)
        if typ == "p" and stage in PREFIX_PHASE:
            if frag in START_ONLY_PREFIXES and i != 0:
                return
            if frag == "a" and self.w[1] in VOWELS or frag == "an" and self.w[2] not in VOWELS:
                return
            if n - (i + L) >= 3:
                consider(L * 1.5 - 2.0, (frag, "p", key), i + L, PREFIX_PHASE[stage])
        elif typ == "r" and stage in (0, 5, 6, 1):
            sc = L * 3.0 - 2.0 + (2.0 if L >= 4 else 0.0) - (3.0 if L <= 2 else 0.0)
            if stage == 1:
                if L < 4:
                    return
                sc -= 8.0  # a second root needs strong evidence
            nxt = 1 if stage != 1 else 2
            consider(sc, (frag, "r", key), i + L, nxt)
            if nxt == 1 and i + L < n and self.w[i + L] in VOWELS:
                consider(sc, (frag, "r", key), i + L, -1)
        elif typ == "s" and stage in (1, 2):
            consider(L * 1.0 - 2.0, (frag, "s", key), i + L, 2)


def related_forms(w: str) -> set[str]:
    out = set()
    for lem in wn.lemmas(w):
        for r in lem.derivationally_related_forms():
            out.add(r.name().lower())
        for p in lem.pertainyms():
            out.add(p.name().lower())
    # adverbs: WordNet links e.g. quickly -> quick via pertainyms of the adverb lemma
    return {x for x in out if "_" not in x and len(x) >= 3}


# ───────────────────────── WordNet ─────────────────────────
def wordnet_info(w: str, vocab_ok) -> dict:
    syns = wn.synsets(w)
    if not syns:
        return {}
    syn_out, ant_out, ex_out, defs = [], [], [], []
    seen = {w}
    for s in syns[:6]:
        for lem in s.lemmas():
            name = lem.name().lower()
            if "_" not in name and name not in seen and vocab_ok(name):
                seen.add(name)
                syn_out.append(name)
            for a in lem.antonyms():
                an = a.name().lower()
                if "_" not in an and an not in ant_out and an != w:
                    ant_out.append(an)
        # indirect antonyms for adjective satellites
        if s.pos() == "s":
            for head in s.similar_tos():
                for lem in head.lemmas():
                    for a in lem.antonyms():
                        an = a.name().lower()
                        if "_" not in an and an not in ant_out and an != w:
                            ant_out.append(an)
        for e in s.examples():
            if re.search(r"\b" + re.escape(w[:max(3, len(w) - 2)]), e) and len(ex_out) < 3:
                ex_out.append(e)
    return {"syn": syn_out[:8], "ant": ant_out[:6], "wnex": ex_out}


NEG_PREFIXES = ("un", "in", "im", "il", "ir", "dis", "non", "mis")


def morph_antonyms(w: str, known: set[str]) -> list[str]:
    out = []
    for p in NEG_PREFIXES:
        if w.startswith(p) and w[len(p):] in known and len(w) - len(p) >= 4:
            out.append(w[len(p):])
        if p + w in known:
            out.append(p + w)
    return out


# ───────────────────────── main ─────────────────────────
def main():
    awl = json.load(open(ROOT / "data" / "awl.json", encoding="utf-8"))
    ec = load_ecdict(set(awl))
    print(f"ECDICT single words: {len(ec)}")

    # list membership
    members: dict[str, set[str]] = {}
    # learners of a list already know the basics below it: drop 中考 (zk) words everywhere,
    # and 高考 (gk) words from the lists above CET-4 (AWL keeps them: they matter in academic use)
    def basic(r, lid):
        tags = r["tag"].split()
        return "zk" in tags or (lid not in ("cet4", "awl") and "gk" in tags)

    for lid, _, tag in LISTS:
        if tag:
            members[lid] = {w for w, r in ec.items() if tag in r["tag"].split() and not basic(r, lid)}
    # AWL: headwords plus common family members that ECDICT knows (via its lemma map)
    awl_words = {w for w in awl if w in ec and not basic(ec[w], "awl")}
    members["awl"] = awl_words
    # alias: British -ise spellings
    for w in list(awl):
        if w not in ec and w.replace("ise", "ize") in ec:
            members["awl"].add(w.replace("ise", "ize"))
        elif w not in ec and w.replace("yse", "yze") in ec:
            members["awl"].add(w.replace("yse", "yze"))
    missing_awl = [w for w in awl if not any(v in ec for v in (w, w.replace("ise", "ize"), w.replace("yse", "yze")))]
    universe = set().union(*members.values())
    print(f"universe: {len(universe)}   AWL not in ECDICT: {missing_awl}   AWL dropped as basic: {len(awl) - len(members['awl'])}")

    common = {w for w, r in ec.items() if 0 < int(r["frq"] or 0) <= 30000 or w in universe}
    vocab_ok = lambda x: x in common  # noqa: E731

    entries, forms = load_roots()
    strict_base = {w for w, r in ec.items() if len(w) >= 4 and 0 < int(r['frq'] or 0) <= 10000}
    seg = Segmenter(entries, forms, strict_base)

    details: dict[str, dict] = {}
    root_family: dict[str, list[str]] = defaultdict(list)
    forms_map: dict[str, str] = {}
    stats = Counter()

    for w in sorted(universe):
        r = ec[w]
        zh = clean_zh(r["translation"])
        ex = parse_exchange(r["exchange"])
        d = {
            "w": w,
            "ph": r["phonetic"],
            "zh": zh,
            "en": [x.strip() for x in r["definition"].replace("\\n", "\n").split("\n") if x.strip()][:3],
            "lists": [lid for lid, _, _ in LISTS if w in members[lid]],
            "rank": rank_of(r),
            "collins": int(r["collins"] or 0),
            "oxford": r["oxford"] == "1",
        }
        if ex:
            d["ex"] = {k: v for k, v in ex.items() if k in "pdi3rts"}
            for k, v in ex.items():
                if k in "pdi3rts":
                    for form in v.split("/"):
                        if form and form not in universe:
                            forms_map.setdefault(form, w)
        lemma = ex.get("0")
        segs = None if (lemma and lemma != w) else seg.segment(w, related_forms(w))
        if segs:
            d["seg"] = [list(s) for s in segs]
            stats["seg"] += 1
            for s in segs:
                if s[1] in ("p", "r", "s") and w not in root_family[s[2]]:
                    root_family[s[2]].append(w)
        info = wordnet_info(w, vocab_ok)
        ants = info.get("ant", [])
        for a in morph_antonyms(w, common):
            if a not in ants:
                ants.append(a)
        if ants:
            d["ant"] = ants[:6]
            stats["ant"] += 1
        if info.get("syn"):
            d["syn"] = info["syn"]
            stats["syn"] += 1
        if info.get("wnex"):
            d["wnex"] = info["wnex"]
            stats["wnex"] += 1
        details[w] = d

    # roots.json: keep only morphemes with >=2 words in the universe; drop noisy segs otherwise
    roots_out = {}
    for key, meta in entries.items():
        fam = root_family.get(key, [])
        if meta["type"] == "r" and len(fam) < 2:
            continue
        fam.sort(key=lambda x: details[x]["rank"])
        roots_out[key] = {**meta, "words": fam[:200], "n": len(fam)}
    for w, d in details.items():
        if "seg" in d:
            bad = [s for s in d["seg"] if s[1] == "r" and s[2] not in roots_out]
            if bad:
                del d["seg"]
                stats["seg"] -= 1
            else:
                for s in d["seg"]:
                    if s[1] in ("p", "r", "s"):
                        s.append(entries[s[2]]["zh"])

    # ── write ──
    (OUT / "lists").mkdir(parents=True, exist_ok=True)
    (OUT / "words").mkdir(parents=True, exist_ok=True)
    for f in (OUT / "words").glob("*.json"):
        f.unlink()
    meta = []
    for lid, label, _ in LISTS:
        ws = sorted(members[lid], key=lambda x: (details[x]["rank"], x))
        rows = [[w, short_zh(details[w]["zh"]), details[w]["rank"]] for w in ws]
        dump(OUT / "lists" / f"{lid}.json", rows)
        meta.append({"id": lid, "label": label, "n": len(rows)})
        print(f"  list {lid:6s} {len(rows):6d}")
    dump(OUT / "lists.json", meta)

    shards: dict[str, dict] = defaultdict(dict)
    for w, d in details.items():
        shards[shard_key(w)][w] = d
    for k, v in shards.items():
        dump(OUT / "words" / f"{k}.json", v)
    dump(OUT / "roots.json", roots_out)
    (ROOT / "worker" / "src").mkdir(parents=True, exist_ok=True)
    dump(ROOT / "worker" / "src" / "words.json", sorted(details))  # explain() only caches these
    dump(OUT / "forms.json", forms_map)
    dump(OUT / "zh.json", sorted(([w, "；".join(details[w]["zh"])[:80]] for w in details), key=lambda x: details[x[0]]["rank"]))

    import hashlib
    h = hashlib.sha1()
    for f in sorted(OUT.rglob("*.json")):
        if f.name != "version.json":
            h.update(f.read_bytes())
    dump(OUT / "version.json", {"v": h.hexdigest()[:10]})

    n = len(details)
    print(f"words: {n}  shards: {len(shards)}  roots kept: {len(roots_out)}")
    for k in ("seg", "ant", "syn", "wnex"):
        print(f"  coverage {k:5s} {stats[k]:6d}  {stats[k] / n:6.1%}")
    size = sum(p.stat().st_size for p in OUT.rglob("*.json"))
    print(f"output size: {size / 1e6:.1f} MB")


def shard_key(w: str) -> str:
    k = re.sub(r"[^a-z]", "", w)[:2]
    return k if len(k) == 2 else (k + "_")


def dump(path: Path, obj):
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    tmp.replace(path)


if __name__ == "__main__":
    sys.exit(main())

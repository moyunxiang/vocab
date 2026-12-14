# Vocab — moyunxiang.com/vocab

A vocabulary site for Chinese learners of English: word cards with **root/affix breakdown, antonyms,
synonyms and example sentences**, spaced-repetition study (SM-2), quizzes, root families, and an AI
generator that turns a Chinese idea into an English passage with the list words highlighted.

Lists: CET-4, CET-6, IELTS, TOEFL, GRE, Academic Word List (AWL). Basic words (中考; plus 高考 for the
lists above CET-4) are left out of each list.

```
build/build.py     builds docs/data/ from ECDICT + WordNet + data/awl.json + data/roots.yaml
data/roots.yaml    hand-written prefix / root / suffix table used by the rule-based segmenter
docs/              the static site (GitHub Pages, served at /vocab/), vanilla ES modules, no build step
worker/            Cloudflare Worker for /vocab/api/* (Workers AI + KV cache + rate limits)
```

## Build the data

```sh
# one-time downloads into raw/ (git-ignored)
mkdir -p raw/nltk_data/corpora
curl -L -o raw/ecdict.csv https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv
curl -L -o raw/nltk_data/corpora/wordnet.zip https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/wordnet.zip
uv run python build/build.py      # prints list sizes and coverage of roots / antonyms / examples
```

## Run locally

```sh
python3 -m http.server -d docs 4125            # http://127.0.0.1:4125/
cd worker && npm install && npx wrangler dev --remote   # API on :8787 (Workers AI needs --remote)
# then open http://127.0.0.1:4125/?api=http://127.0.0.1:8787/vocab/api  (saved in localStorage)
```

## Deploy

- Site: push to `main`; GitHub Pages serves `docs/` at `https://moyunxiang.com/vocab/`.
  After changing JS/CSS run `python3 build/bump.py` (stamps one version on index.html and every module import). Data files are versioned automatically
  through `docs/data/version.json`.
- API: `cd worker && npx wrangler deploy` (custom domain `vocab-api.moyunxiang.com`; moyunxiang.com itself is DNS-only to GitHub, so a route on it would never run). The model chain is the
  `MODELS` var in `wrangler.toml`.

## API

Base URL: `https://vocab-api.moyunxiang.com` (CORS allows moyunxiang.com and localhost).

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/vocab/api/explain?w=` | word in the site's word list | etymology, memory hook, scene examples; cached in KV |
| POST | `/vocab/api/generate` | `{zh, level, style, length, words?}` | Chinese idea → English passage |
| POST | `/vocab/api/upgrade` | `{zh}` | plain vs. advanced translation + swaps |
| POST | `/vocab/api/story` | `{words, zh}` | story using 2–8 given words |
| GET | `/vocab/api/lookup?q=` | Chinese, ≤ 40 chars | English candidates |

Per-IP rate limits (approximate, per Cloudflare location): 8/min for generation, 30/min for explain/lookup. Inputs are capped (300 Chinese
characters) and never logged.

## Data licences

- [ECDICT](https://github.com/skywind3000/ECDICT) — MIT License, © skywind3000.
- [WordNet 3.0](https://wordnet.princeton.edu/license-and-commercial-use) — © Princeton University, WordNet licence (free use with notice).
- Academic Word List — Coxhead, A. (2000). *A New Academic Word List*. TESOL Quarterly 34(2).
- Pronunciation audio is streamed from Youdao's public dictvoice endpoint, with browser speech synthesis as fallback.

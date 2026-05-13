#!/usr/bin/env python3
# =============================================================================
# apps/agent/src/nlp/analyzer.py
#
# Lightweight NLP sentiment + signal extractor.
# Called by the TypeScript agents via child_process.execFile()
#
# Input  (stdin):  JSON  { "texts": [...], "mode": "sentiment|signals|both" }
# Output (stdout): JSON  { "sentiment": {...}, "signals": {...} }
#
# Dependencies (all free, no API key needed):
#   pip install vaderSentiment textblob spacy
#   python -m spacy download en_core_web_sm
#
# Why Python instead of doing this in TS?
#   VADER is battle-tested for social media text (Reddit, Glassdoor).
#   TextBlob gives us subjectivity scoring for free.
#   spaCy gives us NER to extract company names, locations, money mentions.
# =============================================================================

import sys
import json
import re
from typing import Any

# ── Lazy imports (graceful fallback if a lib isn't installed) ─────────────────

try:
    from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer
    VADER_OK = True
except ImportError:
    VADER_OK = False

try:
    from textblob import TextBlob
    TEXTBLOB_OK = True
except ImportError:
    TEXTBLOB_OK = False

try:
    import spacy
    _nlp = spacy.load("en_core_web_sm", disable=["parser"])
    SPACY_OK = True
except Exception:
    SPACY_OK = False

# ── VADER singleton ───────────────────────────────────────────────────────────

_vader = SentimentIntensityAnalyzer() if VADER_OK else None

# =============================================================================
# Signal keyword lists
# =============================================================================

RED_SIGNALS = {
    "salary_delay":   ["salary delay", "salary not paid", "pending salary", "payment delay",
                       "delayed salary", "didn't get paid", "unpaid"],
    "toxic_culture":  ["toxic", "hostile", "abusive", "harassment", "bully", "manipulative",
                       "terrible management", "toxic workplace"],
    "layoffs":        ["laid off", "layoff", "retrenchment", "fired", "job cuts", "downsizing",
                       "restructuring", "pink slip", "mass firing"],
    "fraud":          ["fraud", "scam", "fake", "cheated", "ponzi", "money laundering",
                       "embezzlement", "illegal"],
    "no_growth":      ["no growth", "career stagnation", "dead end", "no promotion",
                       "no learning", "no raise", "glass ceiling"],
    "overwork":       ["overworked", "no work life balance", "burnout", "80 hours",
                       "working weekends", "no leave", "crunch"],
    "high_attrition": ["high attrition", "people leaving", "everyone leaving", "mass exodus",
                       "brain drain", "turnover"],
    "fake_reviews":   ["fake reviews", "paid reviews", "management review", "hr wrote"],
}

GREEN_SIGNALS = {
    "good_pay":       ["good salary", "competitive pay", "above market", "great compensation",
                       "well paid", "good package", "salary on time"],
    "learning":       ["learning", "growth", "upskill", "training", "mentorship",
                       "career development", "promotion"],
    "work_life":      ["work life balance", "flexible", "remote", "hybrid", "wfh",
                       "great culture", "good hours"],
    "job_security":   ["job security", "stable", "long term", "secure", "reliable employer"],
    "good_mgmt":      ["good management", "great leadership", "supportive manager",
                       "transparent", "open culture", "flat hierarchy"],
    "hiring":         ["hiring", "expanding", "growing team", "new roles", "scaling"],
}

# =============================================================================
# Helpers
# =============================================================================

def clean_text(text: str) -> str:
    """Strip URLs, HTML tags, excessive whitespace."""
    text = re.sub(r"https?://\S+", " ", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def vader_score(text: str) -> dict[str, float]:
    """VADER compound + component scores."""
    if not _vader:
        return {"compound": 0.0, "pos": 0.0, "neu": 0.5, "neg": 0.0}
    scores = _vader.polarity_scores(text)
    return {
        "compound": round(scores["compound"], 4),
        "pos":      round(scores["pos"],      4),
        "neu":      round(scores["neu"],      4),
        "neg":      round(scores["neg"],      4),
    }


def textblob_score(text: str) -> dict[str, float]:
    """TextBlob polarity (-1 to 1) + subjectivity (0 to 1)."""
    if not TEXTBLOB_OK:
        return {"polarity": 0.0, "subjectivity": 0.5}
    blob = TextBlob(text)
    return {
        "polarity":     round(blob.sentiment.polarity,     4),
        "subjectivity": round(blob.sentiment.subjectivity, 4),
    }


def extract_signals(texts: list[str]) -> dict[str, Any]:
    """
    Count keyword hits across all texts.
    Returns: { red: { salary_delay: 3, toxic_culture: 1 ... },
               green: { good_pay: 5, ... },
               topRedSignals: [...],
               topGreenSignals: [...] }
    """
    combined = " ".join(texts).lower()

    red_counts:   dict[str, int] = {}
    green_counts: dict[str, int] = {}

    for signal, keywords in RED_SIGNALS.items():
        count = sum(combined.count(kw) for kw in keywords)
        if count > 0:
            red_counts[signal] = count

    for signal, keywords in GREEN_SIGNALS.items():
        count = sum(combined.count(kw) for kw in keywords)
        if count > 0:
            green_counts[signal] = count

    # Top 5 by hit count
    top_red   = sorted(red_counts.items(),   key=lambda x: x[1], reverse=True)[:5]
    top_green = sorted(green_counts.items(), key=lambda x: x[1], reverse=True)[:5]

    return {
        "red":            red_counts,
        "green":          green_counts,
        "topRedSignals":  [f"{k} ×{v}" for k, v in top_red],
        "topGreenSignals":[f"{k} ×{v}" for k, v in top_green],
    }


def extract_entities(texts: list[str]) -> dict[str, list[str]]:
    """
    spaCy NER — extract ORG, GPE (locations), MONEY mentions.
    Used to cross-check company name consistency across sources.
    """
    if not SPACY_OK:
        return {"orgs": [], "locations": [], "money": []}

    combined = " ".join(texts)[:50_000]  # cap at 50k chars for speed
    doc      = _nlp(combined)

    orgs:      list[str] = []
    locations: list[str] = []
    money:     list[str] = []

    seen: set[str] = set()

    for ent in doc.ents:
        key = ent.text.strip().lower()
        if key in seen or len(key) < 2:
            continue
        seen.add(key)

        if ent.label_ == "ORG":
            orgs.append(ent.text.strip())
        elif ent.label_ in ("GPE", "LOC"):
            locations.append(ent.text.strip())
        elif ent.label_ == "MONEY":
            money.append(ent.text.strip())

    return {
        "orgs":      orgs[:20],
        "locations": locations[:10],
        "money":     money[:10],
    }


# =============================================================================
# Sentiment aggregation across multiple texts
# =============================================================================

def aggregate_sentiment(texts: list[str]) -> dict[str, Any]:
    """
    Run VADER + TextBlob on each text, return weighted aggregate.
    Weights: longer texts carry more weight (proxy for detail).
    """
    if not texts:
        return {
            "score":        5.0,
            "label":        "neutral",
            "compound":     0.0,
            "polarity":     0.0,
            "subjectivity": 0.5,
            "sampleSize":   0,
            "distribution": {"positive": 0, "neutral": 0, "negative": 0},
        }

    vader_compounds: list[float] = []
    tb_polarities:   list[float] = []
    tb_subjectivities: list[float] = []
    distribution = {"positive": 0, "neutral": 0, "negative": 0}

    for raw in texts:
        text   = clean_text(raw)
        weight = max(1, min(len(text) // 100, 5))  # 1–5 weight by length

        vs = vader_score(text)
        ts_ = textblob_score(text)

        vader_compounds.extend([vs["compound"]] * weight)
        tb_polarities.extend([ts_["polarity"]] * weight)
        tb_subjectivities.extend([ts_["subjectivity"]] * weight)

        # Distribution bucket
        if vs["compound"] >= 0.05:
            distribution["positive"] += 1
        elif vs["compound"] <= -0.05:
            distribution["negative"] += 1
        else:
            distribution["neutral"] += 1

    avg_compound    = sum(vader_compounds)    / len(vader_compounds)
    avg_polarity    = sum(tb_polarities)      / len(tb_polarities)
    avg_subjectivity= sum(tb_subjectivities)  / len(tb_subjectivities)

    # Blend VADER (60%) + TextBlob (40%) → normalise to 0–10
    blended = (avg_compound * 0.6) + (avg_polarity * 0.4)
    score   = round((blended + 1) * 5, 2)   # -1..1 → 0..10
    score   = max(0.0, min(10.0, score))

    label = (
        "very_positive" if score >= 8.0 else
        "positive"      if score >= 6.5 else
        "neutral"       if score >= 4.5 else
        "negative"      if score >= 2.5 else
        "very_negative"
    )

    return {
        "score":        score,
        "label":        label,
        "compound":     round(avg_compound,     4),
        "polarity":     round(avg_polarity,     4),
        "subjectivity": round(avg_subjectivity, 4),
        "sampleSize":   len(texts),
        "distribution": distribution,
    }


# =============================================================================
# Entry point
# =============================================================================

def main() -> None:
    try:
        payload  = json.loads(sys.stdin.read())
        texts    = payload.get("texts", [])
        mode     = payload.get("mode", "both")   # sentiment | signals | entities | both

        if not isinstance(texts, list):
            raise ValueError("texts must be a list of strings")

        # Sanitise
        texts = [str(t)[:5_000] for t in texts if t][:500]  # cap at 500 texts, 5k chars each

        result: dict[str, Any] = {
            "ok":          True,
            "sampleSize":  len(texts),
            "libraries":   {
                "vader":    VADER_OK,
                "textblob": TEXTBLOB_OK,
                "spacy":    SPACY_OK,
            },
        }

        if mode in ("sentiment", "both"):
            result["sentiment"] = aggregate_sentiment(texts)

        if mode in ("signals", "both"):
            result["signals"] = extract_signals(texts)

        if mode == "entities":
            result["entities"] = extract_entities(texts)

        print(json.dumps(result))

    except Exception as exc:
        # Always output valid JSON — TS side checks ok: false
        error_result = {
            "ok":    False,
            "error": str(exc),
            "sentiment": {
                "score": 5.0, "label": "neutral",
                "compound": 0.0, "polarity": 0.0,
                "subjectivity": 0.5, "sampleSize": 0,
                "distribution": {"positive": 0, "neutral": 0, "negative": 0},
            },
            "signals": {
                "red": {}, "green": {},
                "topRedSignals": [], "topGreenSignals": [],
            },
        }
        print(json.dumps(error_result))
        sys.exit(0)   # exit 0 so TS doesn't treat it as a crash


if __name__ == "__main__":
    main()
#!/usr/bin/env python3
"""
spec: FEATURES §9.3, LOCALIZATION §3.4, PLAN Phase 9
Stdlib-only script to refresh or verify the 46 profanity lists in assets/profanity/<lang>.txt.

Usage:
  python scripts/fetch-profanity-lists.py --check
  python scripts/fetch-profanity-lists.py --generate-starters
  python scripts/fetch-profanity-lists.py --fetch [--lang en,pl]
"""
from __future__ import annotations

import argparse
import hashlib
import pathlib
import sys
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
PROFANITY_DIR = ROOT / "assets" / "profanity"

# Pinned LDNOOBW commit (Shutterstock List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words, CC BY 4.0)
LDNOOBW_COMMIT = "25e6799b44a0921f95382e60072009b408135361"
LDNOOBW_BASE_URL = (
    f"https://raw.githubusercontent.com/LDNOOBW/"
    f"List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words/{LDNOOBW_COMMIT}/"
)

# All 46 languages required by FEATURES §9.3: (code, English name, source, upstream filename or None)
LANGUAGES: list[tuple[str, str, str, str | None]] = [
    ("en", "English", "ldnoobw", "en"),
    ("es", "Spanish", "ldnoobw", "es"),
    ("fr", "French", "ldnoobw", "fr"),
    ("de", "German", "ldnoobw", "de"),
    ("it", "Italian", "ldnoobw", "it"),
    ("pt", "Portuguese", "ldnoobw", "pt"),
    ("nl", "Dutch", "ldnoobw", "nl"),
    ("pl", "Polish", "ldnoobw", "pl"),
    ("ru", "Russian", "ldnoobw", "ru"),
    ("uk", "Ukrainian", "community", None),
    ("cs", "Czech", "ldnoobw", "cs"),
    ("sk", "Slovak", "community", None),
    ("sl", "Slovenian", "community", None),
    ("hr", "Croatian", "community", None),
    ("sr", "Serbian", "community", None),
    ("bs", "Bosnian", "community", None),
    ("bg", "Bulgarian", "community", None),
    ("ro", "Romanian", "community", None),
    ("hu", "Hungarian", "ldnoobw", "hu"),
    ("el", "Greek", "community", None),
    ("tr", "Turkish", "ldnoobw", "tr"),
    ("ar", "Arabic", "ldnoobw", "ar"),
    ("fa", "Persian", "ldnoobw", "fa"),
    ("he", "Hebrew", "community", None),
    ("hi", "Hindi", "ldnoobw", "hi"),
    ("ur", "Urdu", "community", None),
    ("bn", "Bengali", "community", None),
    ("ta", "Tamil", "community", None),
    ("te", "Telugu", "community", None),
    ("mr", "Marathi", "community", None),
    ("th", "Thai", "ldnoobw", "th"),
    ("vi", "Vietnamese", "community", None),
    ("id", "Indonesian", "community", None),
    ("ms", "Malay", "community", None),
    ("tl", "Tagalog", "ldnoobw", "fil"),
    ("zh", "Chinese", "ldnoobw", "zh"),
    ("ja", "Japanese", "ldnoobw", "ja"),
    ("ko", "Korean", "ldnoobw", "ko"),
    ("sv", "Swedish", "ldnoobw", "sv"),
    ("no", "Norwegian", "ldnoobw", "no"),
    ("da", "Danish", "ldnoobw", "da"),
    ("fi", "Finnish", "ldnoobw", "fi"),
    ("et", "Estonian", "community", None),
    ("lv", "Latvian", "community", None),
    ("lt", "Lithuanian", "community", None),
    ("ca", "Catalan", "community", None),
]

STARTER_ENTRIES: dict[str, list[str]] = {
    "en": [
        "fuck*",
        "shit*",
        "bitch*",
        "asshole*",
        "bastard*",
        "*cunt*",
        "dickhead*",
        "motherfuck*",
        "bullshit",
        "damn",
        "crap",
        "son of a bitch",
        "piece of shit",
        "@allow scunthorpe",
        "@allow document",
        "@allow documentary",
        "@allow shiitake",
    ],
    "pl": [
        "# Curated Polish inflection prefixes (LOCALIZATION §3.4)",
        "kurw*",
        "kurew*",
        "skurw*",
        "pierdol*",
        "pierdoł*",
        "spierdal*",
        "wypierdal*",
        "opierdal*",
        "jeb*",
        "zjeb*",
        "pojeb*",
        "wyjeb*",
        "chuj*",
        "huj*",
        "pizd*",
        "piźd*",
        "sukinsyn*",
        "gówn*",
        "gown*",
        "dup*",
        "fiut*",
        "cipk*",
        "sra*",
        "jasna cholera",
        "do cholery",
        "@allow duplikat",
        "@allow duplikacja",
        "@allow duplikować",
        "@allow dupleks",
        "@allow kurczak",
        "@allow kura",
        "@allow kurier",
        "@allow kurs",
        "@allow kursant",
        "@allow sracz",
        "@allow pedałować",
    ],
    "es": ["mierda*", "puta*", "joder*", "cabron*", "coño", "gilipollas", "hijo de puta"],
    "fr": ["merde*", "putain*", "connard*", "salope*", "encule*", "bordel", "fils de pute"],
    "de": ["scheiss*", "scheiß*", "fick*", "arschloch*", "hurensohn", "verdammt", "miststück"],
    "it": ["cazzo*", "merda*", "stronzo*", "vaffanculo", "puttana*", "figlio di puttana"],
    "pt": ["porra*", "merda*", "caralho*", "puta*", "foder*", "filho da puta"],
    "nl": ["kut*", "klootzak*", "godverdomme", "tering*", "tyfus*", "lul"],
    "ru": ["бляд*", "блять", "сук*", "хуй*", "хуе*", "пизд*", "еба*", "ёба*", "дерьмо"],
    "uk": ["бляд*", "блять", "сук*", "хуй*", "пізд*", "єба*", "гівно"],
    "cs": ["kurv*", "píč*", "pic*", "mrd*", "sráč*", "kokot*", "hovno"],
    "sk": ["kurv*", "pič*", "mrd*", "kokot*", "jeb*", "hovno"],
    "sl": ["kurba*", "pizda*", "jebi*", "sranje", "dreka*"],
    "hr": ["kurac*", "pičk*", "jebi*", "sranje", "govno", "kurv*"],
    "sr": ["курац*", "пичк*", "јеби*", "срање", "говно", "kurac*", "pick*"],
    "bs": ["kurac*", "pičk*", "jebi*", "sranje", "govno"],
    "bg": ["майната", "путка*", "кур*", "еба*", "лайна"],
    "ro": ["pula*", "pulă", "pizd*", "fut*", "cacat*", "căcat*"],
    "hu": ["bazdmeg", "basz*", "kurva*", "geci*", "fasz*", "szar*"],
    "el": ["μαλακ*", "γαμ*", "σκατα", "σκατά", "πουτάν*"],
    "tr": ["siktir*", "sik*", "amına", "orospu*", "piç*", "yarrak*"],
    "ar": ["كس", "شرموطة", "ابن الكلب", "لعنة", "خرا"],
    "fa": ["کیر*", "کس*", "جنده", "لعنتی", "گه"],
    "he": ["זין", "כוס", "בן זונה", "חרא", "מניאק"],
    "hi": ["चूतिया", "मादरचोद", "बहनचोद", "भोसड़ी", "कमीना"],
    "ur": ["حرامی", "کمینہ", "بکواس", "گدھا"],
    "bn": ["হারামজাদা", "শালা", "কুত্তা", "বালের"],
    "ta": ["தேவடியா", "புண்டை", "ஓத்தா", "மயிரு"],
    "te": ["లంజ", "దెంగు", "పూకు", "బేవకూఫ్"],
    "mr": ["भोसडी", "मादरचोद", "हरामखोर", "गांडू"],
    "th": ["เหี้ย", "สัตว์", "ควย", "เย็ด", "แม่ง"],
    "vi": ["địt*", "đụ*", "lồn*", "cặc*", "đéo", "vãi lồn"],
    "id": ["anjing", "bangsat", "kontol", "memek", "bajingan", "brengsek"],
    "ms": ["babi", "bodoh", "celaka", "pukimak", "lancau"],
    "tl": ["putang ina", "gago*", "tangina*", "ulol", "tarantado"],
    "zh": ["操你妈", "傻逼", "他妈的", "妈的", "草泥马", "混蛋"],
    "ja": ["くそ", "クソ", "ばか", "バカ", "ちくしょう", "ファック"],
    "ko": ["씨발", "시발", "병신", "개새끼", "좆*", "미친놈"],
    "sv": ["fan", "jävla*", "skit*", "kuk*", "fitta*", "helvete"],
    "no": ["faen", "jævla*", "dritt*", "kuk*", "fitte*", "helvete"],
    "da": ["fanden", "lort*", "pik*", "fisse*", "satans", "røvhul"],
    "fi": ["vittu*", "perkele*", "saatana*", "paska*", "helvetti"],
    "et": ["vitt*", "türa*", "persse", "kurat", "sitt*"],
    "lv": ["pist*", "dirsa*", "sūds*", "mauka*", "bļe"],
    "lt": ["blet", "kurva*", "šūdas*", "pyzd*", "nachui"],
    "ca": ["merda*", "puta*", "collons", "fotre*", "fill de puta"],
}


def build_header(code: str, name: str, source: str, upstream: str | None) -> str:
    if source == "ldnoobw" and upstream is not None:
        return (
            f"# Texther profanity list — {code} ({name})\n"
            f"# Source: LDNOOBW ({LDNOOBW_BASE_URL}{upstream}, commit {LDNOOBW_COMMIT}) + Texther starter curation\n"
            f"# License: CC-BY-4.0 (LDNOOBW) / MIT (Texther additions)\n"
        )
    return (
        f"# Texther profanity list — {code} ({name})\n"
        f"# Source: Texther community starter list (offline curated)\n"
        f"# License: MIT\n"
    )


def generate_starters() -> int:
    PROFANITY_DIR.mkdir(parents=True, exist_ok=True)
    for code, name, source, upstream in LANGUAGES:
        entries = STARTER_ENTRIES.get(code, [])
        header = build_header(code, name, source, upstream)
        body = "\n".join(entries) + "\n"
        out_path = PROFANITY_DIR / f"{code}.txt"
        out_path.write_text(header + "\n" + body, encoding="utf-8", newline="\n")
    print(f"Generated {len(LANGUAGES)} profanity starter lists in {PROFANITY_DIR}")
    return 0


def check_lists() -> int:
    errors: list[str] = []
    if len(LANGUAGES) != 46:
        errors.append(f"Expected 46 languages, got {len(LANGUAGES)}")

    for code, _name, _source, _upstream in LANGUAGES:
        path = PROFANITY_DIR / f"{code}.txt"
        if not path.is_file():
            errors.append(f"Missing file: {path}")
            continue
        text = path.read_text(encoding="utf-8")
        lines = text.splitlines()
        has_source = any(l.lower().startswith("# source:") for l in lines[:10])
        has_license = any(l.lower().startswith("# license:") for l in lines[:10])
        non_comment = [l.strip() for l in lines if l.strip() and not l.strip().startswith("#")]
        if not has_source:
            errors.append(f"{code}.txt missing '# Source:' header")
        if not has_license:
            errors.append(f"{code}.txt missing '# License:' header")
        if len(non_comment) == 0:
            errors.append(f"{code}.txt has no profanity entries")

    if errors:
        for e in errors:
            print(f"ERROR: {e}", file=sys.stderr)
        return 1
    print(f"Verified all {len(LANGUAGES)} profanity lists OK.")
    return 0


def fetch_upstream(selected: set[str] | None) -> int:
    PROFANITY_DIR.mkdir(parents=True, exist_ok=True)
    for code, name, source, upstream in LANGUAGES:
        if selected and code not in selected:
            continue
        if source != "ldnoobw" or upstream is None:
            continue
        url = LDNOOBW_BASE_URL + upstream
        try:
            with urllib.request.urlopen(url, timeout=15) as resp:
                raw = resp.read()
        except urllib.error.URLError as exc:
            print(f"WARN: failed to fetch {code} from {url}: {exc}", file=sys.stderr)
            continue
        digest = hashlib.sha256(raw).hexdigest()
        upstream_lines = [l.strip() for l in raw.decode("utf-8").splitlines() if l.strip()]
        merged = list(dict.fromkeys(STARTER_ENTRIES.get(code, []) + upstream_lines))
        header = (
            build_header(code, name, source, upstream)
            + f"# Upstream-SHA256: {digest}\n"
        )
        out_path = PROFANITY_DIR / f"{code}.txt"
        out_path.write_text(header + "\n" + "\n".join(merged) + "\n", encoding="utf-8", newline="\n")
        print(f"Updated {code}.txt ({len(merged)} entries, sha256={digest[:12]}...)")
    return 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Manage Texther profanity word lists (46 languages).")
    parser.add_argument("--check", action="store_true", help="Verify all 46 list files and headers")
    parser.add_argument("--generate-starters", action="store_true", help="Write offline curated starter lists")
    parser.add_argument("--fetch", action="store_true", help="Download pinned LDNOOBW lists and merge")
    parser.add_argument("--lang", type=str, default="", help="Comma-separated language codes for --fetch")
    args = parser.parse_args(argv)

    if args.generate_starters:
        return generate_starters()
    if args.check:
        return check_lists()
    if args.fetch:
        sel = {c.strip().lower() for c in args.lang.split(",") if c.strip()} or None
        return fetch_upstream(sel)
    return check_lists()


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

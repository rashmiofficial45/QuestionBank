from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from pathlib import Path
from fractions import Fraction
import re
import unicodedata
from contextlib import nullcontext

import pymupdf as pdf

from diagnostics import DocumentError
from pydantic import BaseModel

from document_layout import analyze_page, center, Layout, read_scanned_columns, scan_page
from layout_cache import page_layout
from detailed_answers import (ANSWER_HEADING, answer_choice_boundary, booklet_body_bounds, CHOICES_HEADING,
                              SECTION, VISION_COPYRIGHT, VISION_TEST_CODE, read_detailed_answers, render_solution)


QUESTION = re.compile(r"^(?:Q(?:uestion)?\.?\s*)?(\d{1,3})[.):](?:\s+|$)(.*)$", re.I)
OCR_QUESTION = re.compile(r"^(?:Q(?:uestion)?\.?\s*)?(\d{1,3})[,.:)](?:\s+|$)(.*)$", re.I)
OPTION = re.compile(r"^\(([A-Za-z])\)\s*(.*)$")
GENERIC_OPTION = re.compile(r"^(?:\(([A-Za-z0-9]{1,4})\)\s*|([A-Za-z0-9]{1,4})[.)](?:\s+|$))(.*)$")
BOOKLET = re.compile(r"^(?:Test\s+)?Booklet(?:\s+(?:Series|Code|Variant))?\s*[:–-]?\s+([A-Z0-9]{1,4})\s*$", re.I)
PASSAGE = re.compile(
    r"^(?:passage|comprehension|case study|data set|directions?)\s*[:(]?\s*(?:for\s+)?"
    r"(?:questions?|Q(?:s|\.\s*Nos?)?\.?)\s*(\d{1,3})\s*(?:[-–—]|to|through)\s*"
    r"(\d{1,3})\s*\)?\s*(?:[:.\-–]\s*|$)(.*)$", re.I)

REQUIRED_SELECTIONS = re.compile(r"(?:^|[.!?:]\s+|\n\s*)(?:please\s+)?(?:select|choose|mark|tick)\s+(?:exactly\s+)?"
                                 r"(two|three|four|[2-9])\s+(?:correct\s+)?(?:options|answers)\b", re.I)
EXPLANATION = re.compile(r"^(?:Explanation\s+(\d{1,3})\s*:|(?:Question\s+)?(\d{1,3})[.)]\s+Explanation\s*:)\s*(.*)$", re.I)
ANSWER_KEY_HEADING = re.compile(r"^answer\s+key\s*:?$", re.I)
PAPER_CODE = re.compile(
    r"\b(?:PT(?:\s*[-–—_:]\s*|\s+)|(?:paper|test)\s+code\s*[:–—-]?\s*)"
    r"([0-9](?:[ \t]*[0-9]){0,7})(?![ \t]*[0-9])\b",
    re.I,
)
COVER_BODY = re.compile(r"^(?:instructions\b|(?:Q(?:uestion)?\s*)?\d{1,3}[.):](?:\s|\(|$))", re.I)
STATEMENT = re.compile(
    r"^(?P<label>(?P<prefix>Statement[ \t]+)?(?:\((?P<wrapped>\d{1,2}|[IVX]+)\)|"
    r"(?P<bare>\d{1,2}|[IVX]+)[.):]))[ \t]+(?P<text>\S.*)$",
    re.I,
)
ROMAN_ORDINALS = dict(zip(("I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"), range(1, 11)))
ASSERTION_REASON = re.compile(
    r"^(?P<label>(?P<kind>Assertion|Reason)(?:[ \t]*\([AR]\))?[ \t]*[:–-])[ \t]*(?P<text>.*)$",
    re.I,
)
KEY_START = re.compile(
    r"(?<![\w.])(\d{1,3})(?:\s*[.):–-]\s*|\s+)"
    r"(?=\(?\s*(?:[A-Za-z]|true|false)\b(?:[\s),;&+]|/(?=[A-Za-z(])|$))",
    re.I,
)
KEY_LABEL = r"(?:\(\s*[A-Za-z]\s*\)|[A-Za-z])"
KEY_SEPARATOR = r"\s*(?:,\s*(?:and\b)?|[&+]|\band\b)\s*"
KEY_VALUE = re.compile(
    rf"(?:{KEY_LABEL}(?:{KEY_SEPARATOR}{KEY_LABEL})*|\(\s*[A-Za-z](?:{KEY_SEPARATOR}[A-Za-z])+\s*\))",
    re.I,
)
KEY_BOOLEAN = re.compile(r"(true|false)|\(\s*(true|false)\s*\)", re.I)
MAX_PAGES = 100
POLITY_TABLES = {6, 18, 23, 25, 27, 35, 39, 43, 47}
POLITY_TABLES_BY_CODE = {"01": POLITY_TABLES, "02": {5, 13, 29, 34, 38}, "03": {6, 19, 28, 43, 47}}
POLITY_PAGES_BY_CODE = {"01": 13, "02": 13, "03": 12}


class Choice(BaseModel):
    id: str
    label: str
    text: str


@dataclass
class Line:
    page: int
    column: int
    box: pdf.Rect
    text: str
    prompt_table: bool = False


def open_paper(path: Path):
    try:
        doc = pdf.open(path)
    except pdf.FileDataError as error:
        raise DocumentError(f"{path.name} could not be opened. Upload a readable PDF.") from error
    problem = None
    if not doc.is_pdf:
        problem = "The selected file is not a PDF."
    elif doc.is_encrypted:
        problem = "The PDF is password-protected. Upload an unlocked copy."
    elif not 1 <= len(doc) <= MAX_PAGES:
        problem = f"The PDF contains {len(doc)} pages. Each file must contain 1–{MAX_PAGES} pages."
    if problem:
        doc.close()
        raise DocumentError(problem)
    return doc


def read_layouts(doc, label, stage, *, include_tables=True, checkpoint=None):
    layouts = []
    for page in doc:
        stage(f"Reading {label} page {page.number + 1} of {len(doc)}")
        layouts.append(page_layout(checkpoint, label.replace(" ", "-"), page.number,
                                   lambda: analyze_page(page, include_tables=include_tables)))
    return layouts


def question_heading(text, scanned):
    # Explicit Q prefixes also occur without punctuation, e.g. "Q12 Which ...".
    text = re.sub(r"^Q(?:uestion)?\.?\s*(?:No\.?\s*)?(\d{1,3})(?:\s*[.):]\s*|\s+|$)",
                  r"\1. ", text, flags=re.I)
    return (OCR_QUESTION if scanned else QUESTION).match(text)


def column_margins(page, layout, explicit_only=False):
    if page.rotation:
        return None
    midpoint = page.rect.width / 2
    anchors = [box.x0 for box, text in layout.lines if (not explicit_only or text.lower().startswith("q")) and question_heading(text, layout.scanned)]
    left = min((x for x in anchors if x < midpoint), default=None)
    right = min((x for x in anchors if x >= midpoint), default=None)
    if left is None or right is None or right - left < page.rect.width * .32:
        return None
    return left, right


def verified_vajiram_grid(layouts, cover, answers):
    """Validate the printed grid and question-number sequence against the supplied key."""
    masthead = re.search(r"PowerUp Prelims Test Series|Prelims CAMP", cover, re.I)
    if (len(layouts) < 2 or not masthead
            or "DO NOT OPEN THIS TEST BOOKLET" not in cover.upper()
            or any(OPTION.match(text) for _, text in layouts[0].lines)):
        return False
    numbers = []
    for layout in layouts[1:]:
        if layout.scanned or not any(box.y0 > 795 and masthead[0].casefold() in text.casefold() for box, text in layout.lines):
            return False
        for x in (28, 304):
            anchors = sorted((box.y0, int(m[1])) for box, text in layout.lines
                             if 46 <= box.y0 < 795 and abs(box.x0 - x) <= 5
                             and (m := question_heading(text, False)))
            numbers.extend(n for _, n in anchors)
    return bool(numbers and numbers == list(range(1, len(numbers) + 1))
                and set(answers) == {("", n) for n in numbers})


def verified_booklet_columns(layouts, cover, answers):
    forum = "forumias.com" in cover.lower() and "Test Code" in cover
    prefit = "PREFIT" in cover and "SIA-A-GS" in cover
    if any(layout.scanned for layout in layouts):
        return None
    if forum or prefit:
        margins = (72, 316) if forum else (36, 320)
    else:
        # Explicit question prefixes distinguish anchors from numbered statements.
        xs = sorted(box.x0 for layout in layouts[1:] for box, text in layout.lines
                    if text.lower().startswith("q") and question_heading(text, False))
        if not xs or xs[-1] - xs[0] < 100 or any(min(x-xs[0], xs[-1]-x) >= 4 for x in xs):
            return None
        margins = (xs[0], xs[-1])
    numbers = []
    for layout in layouts[1:]:
        for x in margins:
            anchors = sorted((box.y0, int(m[1])) for box, text in layout.lines
                             if abs(box.x0 - x) < 4 and (prefit or text.lower().startswith("q"))
                             and (m := question_heading(text, False)))
            numbers.extend(n for _, n in anchors)
    if numbers and numbers == list(range(1, len(numbers) + 1)) and set(answers) == {("", n) for n in numbers}:
        return margins
    return None


def separate_paired_options(page, box, text):
    # PDF producers sometimes emit two adjacent choice cells as one text span.
    pair = re.fullmatch(r"(\(([ac])\)\s+.+?)\s{3,}(\(([bd])\)\s+.+)", text)
    if pair and ord(pair[4]) == ord(pair[2]) + 1:
        marker = page.search_for(f"({pair[4]})", clip=box + (-1, -1, 1, 1))
        if len(marker) == 1 and box.x0 < marker[0].x0 < box.x1:
            x = marker[0].x0
            return [(pdf.Rect(box.x0, box.y0, x, box.y1), pair[1]),
                    (pdf.Rect(x, box.y0, box.x1, box.y1), pair[3])]
    return [(box, text)]


PACKED_OPTION = re.compile(r"(?<!\S)(?:\(([a-l])\)|([a-l])[.)])(?=\s+\S)", re.I)


def split_compact_choices(line, doc, following_labels, scanned):
    """Split a printed row only when each sequential marker can be located."""
    matches = list(PACKED_OPTION.finditer(line.text))
    if len(matches) < 2:
        return [line]
    labels = [m[1] or m[2] for m in matches]
    if any(label.lower() in following_labels for label in labels):
        return [line]
    if any(ord(right) != ord(left) + 1 for left, right in zip(labels, labels[1:])):
        return [line]
    if len({m[0].replace(label, "#") for m, label in zip(matches, labels)}) != 1:
        return [line]
    prefix = line.text[:matches[0].start()].strip()
    if prefix and not (prefix.endswith("?") and labels[0].lower() == "a"):
        return [line]
    if len(matches) == 2 and not scanned and not line.text[:matches[1].start()].endswith("  "):
        return [line]
    page = doc[line.page - 1]
    clip = line.box + (-1, -1, 1, 1)
    if scanned:
        if page.rotation:
            return [line]
        # Re-read just this row. Both passes must agree on the words and labels.
        try:
            _, _, groups = scan_page(page, 7, clip=clip)
        except DocumentError:
            return [line]
        words = [w for group in groups.values() for w in group]
        if " ".join(w.text for w in words) != " ".join(line.text.split()):
            return [line]
        marker_indices = [len(line.text[:m.start()].split()) for m in matches]
        if any(words[i].confidence < 65 for i in marker_indices):
            return [line]
        if len(matches) == 2:
            i = marker_indices[1]
            if words[i].box.x0 - words[i - 1].box.x1 < line.box.height:
                return [line]
        starts = [words[i].box.x0 for i in marker_indices]
    else:
        starts = []
        for m in matches:
            hits = page.search_for(m[0], clip=clip)
            if len(hits) != 1:
                return [line]
            starts.append(hits[0].x0)
    if any(right <= left for left, right in zip(starts, starts[1:])):
        return [line]
    offsets = [m.start() for m in matches]
    if prefix:
        starts.insert(0, line.box.x0)
        offsets.insert(0, 0)
    return [replace(line, text=line.text[start:end].strip(),
                    box=pdf.Rect(left, line.box.y0, right, line.box.y1))
            for start, end, left, right in zip(offsets, offsets[1:] + [len(line.text)],
                                                starts, starts[1:] + [line.box.x1])]


def prepare_generic_lines(lines, doc, layouts):
    # Only protect table cells when separate answer choices follow the table.
    prepared = []
    following_labels = set()
    for line in reversed(lines):
        layout = layouts[line.page - 1]
        if (not line.text.lower().startswith("q") and
                any(inside_table(line, table.box) for table in layout.tables)):
            prepared.append(replace(line, prompt_table={"a", "b"} <= following_labels))
            continue
        parts = split_compact_choices(line, doc, following_labels, layout.scanned)
        for part in reversed(parts):
            if question_heading(part.text, layout.scanned):
                following_labels.clear()
            elif choice := GENERIC_OPTION.match(part.text):
                following_labels.add((choice[1] or choice[2]).lower())
            prepared.append(part)
    prepared.reverse()
    return prepared


def section_heading(text, box, layout):
    marker = SECTION.fullmatch(text)
    if marker and not any(table.box.contains(center(box)) for table in layout.tables):
        return marker
    return None


def read_lines(doc, layouts, polity, stage, columns, checkpoint, *, vision=False, vajiram_grid=False):
    def footer_key(box, text):
        return round(box.y0 / 3), re.sub(r"\d+", "#", text)

    footers = Counter(key for page, layout in zip(doc, layouts) for key in {
        footer_key(box, text) for box, text in layout.lines if box.y0 > page.rect.height * .90
        and (re.fullmatch(r"\(?\d+(?:-[A-Z])?\)?", text) or re.fullmatch(r"[A-Z]+(?:-[A-Z]+)+[ A-Z]*", text))
    })
    for page, layout in enumerate(layouts, start=1):
        split = 300 if polity or vajiram_grid else 316 if vision else columns[page][1] - 8 if page in columns else None
        buckets = [[], []] if split is not None else [[]]
        if (polity or vision or vajiram_grid) and page == 1:
            continue
        top, bottom = booklet_body_bounds(layout, doc[page - 1].rect.height)
        lines = [(box, text) for box, text in layout.lines if top <= box.y0 < bottom and not (
            box.y0 > doc[page - 1].rect.height * .90 and footers[footer_key(box, text)] >= 2)]
        vision_footer = min((box.y0 for box, text in lines if vision and box.y0 > 710 and (
            VISION_COPYRIGHT.match(text) or "www.visionias.in" in text.lower()
        )), default=doc[page - 1].rect.height)
        if polity and layout.scanned and not doc[page - 1].rotation:
            stage(f"Resolving OCR reading order on paper page {page} of {len(doc)}")
            lines = page_layout(checkpoint, "polity-columns", page,
                                lambda: Layout(read_scanned_columns(doc[page - 1]), [], scanned=True)).lines
        if split is not None and not polity:
            lines = sorted(lines, key=lambda pair: (round(pair[0].y0, 1), pair[0].x0))
        if vajiram_grid:
            lines = [cell for box, text in lines for cell in separate_paired_options(doc[page - 1], box, text)]
        for box, text in lines:
            if vision and box.y0 >= vision_footer:
                continue
            if split is not None and not (polity or vajiram_grid) and (box.x0 < split < box.x1 or section_heading(text, box, layout)):
                for bucket in buckets:
                    yield from bucket
                    bucket.clear()
                yield Line(page, 0, box, text)
                continue
            if (polity or vajiram_grid) and (box.y0 < 46 or box.y0 >= 795):
                continue
            column = int(split is not None and box.x0 >= split)
            buckets[column].append(Line(page, column, box, text))
        for bucket in buckets:
            yield from sorted(bucket, key=lambda line: (round(line.box.y0, 1), line.box.x0))


def instruction_heading(text):
    compact = "".join(text.casefold().split()).strip(":.-")
    return bool(re.fullmatch(
        r"(?:general|important|exam(?:ination)?|candidate|test)?(?:instructions?|directions|guidelines)"
        r"(?:(?:to|for)(?:the)?(?:candidates?|students?))?", compact))


SAMPLE_HEADING = re.compile(r"^(?:(?:worked|illustrative)\s+example|example|sample(?:\s+(?:question|item))?)"
                            r"(?:\s+\d+)?\s*[:.–-]?\s*$", re.I)
EXAM_START = re.compile(r"^(?:end of instructions|(?:test|exam(?:ination)?) questions|questions begin"
                        r"|question paper begins|questions)\s*[:.–-]?\s*$", re.I)


SCRATCH_HEADING = re.compile(
    r"^(?:(?:space|pages?|sheets?) (?:provided |reserved )?for rough work|rough work"
    r"|blank page for rough work)\s*[:.–-]?\s*$", re.I)


def exclude_rough_work(lines):
    # Only a standalone writing-space heading at the end of a paper is a boundary.
    # A later question/choice means the page is still part of the exam.
    for i in range(len(lines) - 1, -1, -1):
        text = lines[i].text
        if SCRATCH_HEADING.fullmatch(text):
            return lines[:i]
        if question_heading(text, True) or GENERIC_OPTION.match(text):
            break
    return lines


def cover_subject(layout):
    subjects = set()
    for _, text in sorted(layout.lines, key=lambda pair: (pair[0].y0, pair[0].x0)):
        if instruction_heading(text) or question_heading(text, layout.scanned):
            break
        named = re.fullmatch(r"subject(?: name)?\s*[:–-]\s*([\w &+/-]{1,60})", text, re.I)
        if named:
            return named[1].strip()
        if re.fullmatch(r"geography|(?:indian )?(?:polity|history)|economics|economy|environment|"
                        r"science and technology|current affairs|ethics|mathematics|csat", text, re.I):
            subjects.add(text.title())
    return next(iter(subjects)) if len(subjects) == 1 else None


def answer_body(layouts):
    """Keep physical page indices for explanation crops while excluding key examples."""
    found_instructions = False
    example = False
    first_entry = None
    boundary = None
    for page, layout in enumerate(layouts):
        ordered = sorted(layout.lines, key=lambda pair: (pair[0].y0, pair[0].x0))
        for i, (_, text) in enumerate(ordered):
            key_heading = re.fullmatch(r"(?:(?:official|final)\s+)?answer\s+key\s*[:.]?", text, re.I)
            solutions_heading = re.fullmatch(r"(?:detailed (?:solutions|answers)|solutions)\s*[:.]?", text, re.I)
            if key_heading or found_instructions and solutions_heading:
                if not found_instructions:
                    return layouts
                boundary = page, i
                break
            if instruction_heading(text):
                found_instructions = True
            elif not found_instructions and question_heading(text, layout.scanned):
                return layouts
            elif found_instructions:
                example |= bool(SAMPLE_HEADING.fullmatch(text))
                row = re.fullmatch(r"(?:Q\.?\s*)?\d{1,3}[.):]\s*(.+)", text, re.I)
                if first_entry is None and row and key_cell(row[1]):
                    first_entry = page, i
        if boundary is not None:
            break
    if not found_instructions:
        return layouts
    if boundary is None:
        if example or first_entry is None:
            raise DocumentError("The answers PDF contains instructions. Its official answer section could not be identified.")
        boundary = first_entry
    page, index = boundary
    trimmed = []
    for j, layout in enumerate(layouts[:page + 1]):
        ordered = sorted(layout.lines, key=lambda pair: (pair[0].y0, pair[0].x0))
        prefix = ordered[:index] if j == page else ordered
        metadata = [(box, text) for box, text in prefix if SECTION.fullmatch(text) or BOOKLET.fullmatch(text)]
        trimmed.append(replace(layout, lines=metadata + (ordered[index:] if j == page else [])))
    return trimmed + layouts[page + 1:]


BOOKLET_DIRECTIVE = re.compile(
    r"^(?:do not open (?:this|the) (?:test )?booklet|immediately after the commencement of the exam"
    r"|(?:write|enter|fill in) your roll number|penalty for wrong answers?\s*[:.]?$)", re.I)


def directive_line(text):
    marker = question_heading(text, True)
    return BOOKLET_DIRECTIVE.match((marker[2] if marker else text).strip())


def trim_exam_preamble(lines, layouts, expected_first):
    """Find the first supported exam item after a detected instruction block."""
    heading = next((i for i, line in enumerate(lines) if instruction_heading(line.text) or directive_line(line.text)), None)
    if heading is None or any(re.match(r"^\(?[a-b][.)]", line.text, re.I) for line in lines[:heading]):
        return lines

    start = None
    sample = False
    sample_answered = False
    labels = set()
    boundary = heading
    for i in range(heading + 1, len(lines)):
        line = lines[i]
        if SAMPLE_HEADING.fullmatch(line.text) or EXAM_START.fullmatch(line.text):
            sample = bool(SAMPLE_HEADING.fullmatch(line.text))
            sample_answered = False
            boundary, start = i, None
            labels.clear()
            continue
        if line.prompt_table:
            continue
        marker = question_heading(line.text, layouts[line.page - 1].scanned)
        if sample and sample_answered and marker and int(marker[1]) == 1:
            sample = False
            boundary, start = i - 1, None
        if marker and (start is None or line.page != lines[start].page or line.column != lines[start].column
                       or line.box.x0 <= lines[start].box.x0 + 3):
            start = i
            labels.clear()
        choice = GENERIC_OPTION.match(line.text)
        if start is None or choice is None:
            continue
        label = (choice[1] or choice[2]).lower()
        if label in ("a", "b") or choice[1] and label in ("1", "2", "i", "ii"):
            labels.add(label)
        if not any(pair <= labels for pair in ({"a", "b"}, {"1", "2"}, {"i", "ii"})):
            continue
        if sample:
            sample_answered = True
            continue
        # Statements at the same margin may have temporarily replaced the prompt.
        for j in range(start - 1, boundary, -1):
            prior = lines[j]
            if prior.page != lines[start].page or prior.column != lines[start].column:
                break
            prior_marker = question_heading(prior.text, layouts[prior.page - 1].scanned)
            if prior_marker and (prior.text.lower().startswith("q") or re.match(
                    r"(?:consider|which|what|how|with reference|match|select|choose)\b", prior_marker[2], re.I)):
                start = j
                break
        candidate = question_heading(lines[start].text, layouts[lines[start].page - 1].scanned)
        if directive_line(lines[start].text) or (expected_first is not None and int(candidate[1]) != expected_first):
            labels.clear()
            continue
        beginning = start
        for j in range(start - 1, boundary, -1):
            if SECTION.fullmatch(lines[j].text) or PASSAGE.match(lines[j].text):
                beginning = j
            elif question_heading(lines[j].text, layouts[lines[j].page - 1].scanned):
                break
        return lines[beginning:]
    raise DocumentError("Instructions were found, but the start of the exam questions could not be verified.")


def special_option(value):
    if value.isdecimal() and 1 <= int(value) <= 99:
        return "numeric", int(value)
    if value.upper() in ROMAN_ORDINALS:
        return "roman", ROMAN_ORDINALS[value.upper()]
    return None


def booklet_labels(layouts):
    return {marker[1].upper() for layout in layouts for _, text in layout.lines
            if (marker := BOOKLET.fullmatch(text))}


WRITTEN_PROMPT = re.compile(
    r"^(numerical answer|numeric answer|short answer|fill in the blank|descriptive answer)\s*:", re.I)
WRITTEN_FORMATS = {"numerical answer": "numeric", "numeric answer": "numeric",
                   "short answer": "short_answer", "fill in the blank": "fill_blank",
                   "descriptive answer": "descriptive"}
NUMERIC_LITERAL = r"[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,3})?|\d+\s*/\s*\d+)"


def written_rule(interaction, value):
    if len(value) > 8000 or (interaction != "descriptive" and "\n" in value):
        return None
    if interaction == "descriptive":
        return value
    parts = re.split(r"\s+(?:or)\s+|\s*\|\|\s*", value, flags=re.I)
    if interaction != "numeric":
        return " || ".join(parts) if all(parts) else None
    rules = []
    for part in parts:
        part = part.replace("−", "-").replace("+/-", "±")
        interval = re.fullmatch(rf"({NUMERIC_LITERAL})\s+(?:to|through)\s+({NUMERIC_LITERAL})", part, re.I)
        if interval:
            part = f"[{interval[1]}, {interval[2]}]"
        bounds = re.fullmatch(rf"\[\s*({NUMERIC_LITERAL})\s*,\s*({NUMERIC_LITERAL})\s*\]", part, re.I)
        tolerance = re.fullmatch(rf"({NUMERIC_LITERAL})\s*±\s*({NUMERIC_LITERAL})", part, re.I)
        values = bounds or tolerance or re.fullmatch(rf"({NUMERIC_LITERAL})", part, re.I)
        if not values or any(len(token) > 100 for token in values.groups()):
            return None
        try:
            numbers = [Fraction(re.sub(r"\s+", "", token)) for token in values.groups()]
        except (ValueError, ZeroDivisionError):
            return None
        if (bounds and numbers[0] > numbers[1]) or (tolerance and numbers[1] < 0):
            return None
        rules.append(part)
    return " || ".join(rules)


def read_key(layouts, booklet=None, *, written_entries=None):
    answers = defaultdict(set)
    section = ""
    variants = booklet_labels(layouts)
    current_booklet = None
    if variants and booklet is None:
        return answers
    for layout in layouts:
        for _, text in layout.lines:
            if marker := BOOKLET.fullmatch(text):
                current_booklet, section = marker[1].upper(), ""
                continue
            if variants and current_booklet != booklet:
                continue
            if marker := SECTION.fullmatch(text):
                section = marker[1].casefold()
                continue
            if written_entries is not None:
                numbered = question_heading(text, layout.scanned)
                if numbered and (written := ANSWER_HEADING.fullmatch(numbered[2])) and written[1].strip():
                    written_entries[(section, int(numbered[1]))].add(written[1].strip())
            row = re.fullmatch(r"(\d{1,3})[.) :–-]+(.+)", text)
            if row:
                value = row[2].strip().strip("()")
                labels = [part.strip().strip("()").lower() for part in re.split(KEY_SEPARATOR, value)]
                if all(special_option(label) for label in labels):
                    choice = frozenset(labels)
                    answers[(section, int(row[1]))].add(choice if len(choice) == len(labels) <= 12 else None)
                    continue
            entries = list(KEY_START.finditer(text))
            for position, entry in enumerate(entries):
                next_entry = entries[position + 1] if position + 1 < len(entries) else None
                value = text[entry.end():next_entry.start() if next_entry else len(text)].strip()
                if next_entry:
                    value = value.rstrip(",; ")
                boolean = KEY_BOOLEAN.fullmatch(value)
                if boolean:
                    labels = [(boolean[1] or boolean[2]).lower()]
                else:
                    labels = re.findall(r"\b[a-z]\b", value.lower()) if KEY_VALUE.fullmatch(value) else []
                answer = frozenset(labels)
                answers[(section, int(entry[1]))].add(answer if 1 <= len(labels) == len(answer) <= 12 else None)
    return answers


def resolve_boolean_labels(candidates, boolean_options):
    return {frozenset(boolean_options.get(label, label) for label in candidate) if candidate else None
            for candidate in candidates}


def key_cell(value):
    return bool(KEY_VALUE.fullmatch(value) or KEY_BOOLEAN.fullmatch(value) or special_option(value.strip("()")))


def aligned_key_cells(lines):
    """Read a labelled two-row grid whose cells are separate PDF text objects."""
    rows = []
    for box, value in sorted(lines, key=lambda cell: (center(cell[0]).y, cell[0].x0)):
        if not rows or abs(center(box).y - center(rows[-1][0][0]).y) > 3:
            rows.append([])
        rows[-1].append((box, value))
    entries = []
    for upper, lower in zip(rows, rows[1:]):
        upper = sorted(upper, key=lambda cell: cell[0].x0)
        lower = sorted(lower, key=lambda cell: cell[0].x0)
        if not (re.fullmatch(r"Q(?:uestion)?s?(?:\.?\s*Nos?)?[.:]?", upper[0][1], re.I)
                and re.fullmatch(r"Ans(?:wer)?s?[.:]?", lower[0][1], re.I)):
            continue
        numbers, values = upper[1:], lower[1:]
        if not numbers or len(numbers) != len(values):
            continue
        if all(re.fullmatch(r"\d{1,3}", n) and abs(center(nb).x - center(vb).x) <= 6
               and key_cell(v)
               for (nb, n), (vb, v) in zip(numbers, values)):
            entries.extend((nb, f"{n}. {v}") for (nb, n), (_, v) in zip(numbers, values))
    return entries


def normalize_answer_rows(layouts):
    """Normalize Q prefixes and join adjacent number/answer cells on the same row."""
    normalized = []
    for layout in layouts:
        cells = {tuple(box): text for box, text in aligned_key_cells(layout.lines)}
        lines = []
        pending_numbers = []
        for box, text in layout.lines:
            # Some keys use paired horizontal rows: "Q No. 1 2 3" then "Ans B A C".
            horizontal = re.fullmatch(r"(?:Q(?:uestion)?s?(?:\s*Nos?)?)[.:\s|]+([\d\s|]+)", text, re.I)
            if horizontal:
                numbers = horizontal[1].replace("|", " ").split()
                pending_numbers = numbers if numbers and all(len(n) <= 3 for n in numbers) else []
                continue
            if pending_numbers:
                row = re.fullmatch(r"(?:Ans(?:wer)?s?)[.:\s|]+(.+)", text, re.I)
                if row:
                    values = row[1].replace("|", " ").split()
                    if len(values) == len(pending_numbers) and all(key_cell(v) for v in values):
                        lines.extend((box, f"{n}. {v}") for n, v in zip(pending_numbers, values))
                pending_numbers = []
                if row:
                    continue
            text = re.sub(r"^Q(?:uestion)?\.?\s*(?=\d{1,3}[.):])", "", text, flags=re.I)
            text = cells.get(tuple(box), text)
            if number := re.fullmatch(r"(\d{1,3})[.):]?", text):
                nearest = min(((right.x0, value) for right, value in layout.lines
                               if 1 <= right.x0 - box.x1 <= 120 and abs(right.y0 - box.y0) <= 4),
                              default=None)
                if nearest and (KEY_VALUE.fullmatch(nearest[1]) or KEY_BOOLEAN.fullmatch(nearest[1])):
                    text = f"{number[1]}. {nearest[1]}"
            lines.append((box, text))
        normalized.append(Layout(lines, [], layout.scanned))
    return normalized


def read_explanations(path, stage, checkpoint):
    entries = defaultdict(list)
    current = None
    scanned = False
    section = ""
    numbered = False
    with open_paper(path) as doc:
        for layout in read_layouts(doc, "explanations", stage, include_tables=False, checkpoint=checkpoint):
            scanned |= layout.scanned
            for _, text in sorted(layout.lines, key=lambda line: (line[0].y0, line[0].x0)):
                if marker := SECTION.fullmatch(text):
                    section, current = marker[1].casefold(), None
                elif re.fullmatch(r"(?:answer\s+)?explanations\s*:?", text, re.I):
                    numbered = True
                    current = None
                elif marker := EXPLANATION.match(text):
                    current = [marker[3]]
                    entries[(section, int(marker[1] or marker[2]))].append(current)
                elif numbered and (marker := QUESTION.match(text)):
                    current = [marker[2]]
                    entries[(section, int(marker[1]))].append(current)
                elif QUESTION.match(text):
                    current = None
                elif current is not None:
                    current.append(text)
    return entries, scanned


def statement_marker(line):
    marker = STATEMENT.match(line)
    if not marker:
        return None
    ordinal = marker["wrapped"] or marker["bare"]
    numeric = ordinal.isdecimal()
    number = int(ordinal) if numeric else ROMAN_ORDINALS.get(ordinal.upper(), 0)
    if number > 0:
        return number, (bool(marker["prefix"]), numeric), dict(label=marker["label"], text=marker["text"])
    return None


def structure_statements(block):
    if block["type"] != "paragraph":
        return [block]
    lines = block["text"].split("\n")
    markers = [statement_marker(line) for line in lines]
    start = 0
    index = 0
    parts = []

    def add_paragraph(end):
        text = "\n".join(lines[start:end]).strip()
        if text:
            parts.append(dict(id=f"{block['id']}-part-{len(parts) + 1}", type="paragraph", text=text))

    while index + 1 < len(lines):
        first, second = markers[index:index + 2]
        if not first or not second or first[0] != 1 or second[:2] != (2, first[1]):
            index += 1
            continue
        add_paragraph(index)
        items = [first[2], second[2]]
        index += 2
        while index < len(lines) and (marker := markers[index]) and marker[:2] == (len(items) + 1, first[1]):
            items.append(marker[2])
            index += 1
        parts.append(dict(id=f"{block['id']}-part-{len(parts) + 1}", type="statements", items=items))
        start = index
    if not parts:
        return [block]
    add_paragraph(len(lines))
    return parts


def structure_assertion_reason(block):
    if block["type"] != "paragraph":
        return [block]
    lines = block["text"].split("\n")
    for index, (first, second) in enumerate(zip(lines, lines[1:])):
        assertion = ASSERTION_REASON.match(first)
        reason = ASSERTION_REASON.match(second)
        if (not assertion or not reason or assertion["kind"].lower() != "assertion"
                or reason["kind"].lower() != "reason" or not assertion["text"] or not reason["text"]):
            continue

        parts = [dict(id=f"{block['id']}-pair", type="assertion_reason",
                      assertion=dict(label=assertion["label"], text=assertion["text"]),
                      reason=dict(label=reason["label"], text=reason["text"]))]
        if before := "\n".join(lines[:index]).strip():
            parts.insert(0, dict(id=f"{block['id']}-before-pair", type="paragraph", text=before))
        if after := "\n".join(lines[index + 2:]).strip():
            parts.append(dict(id=f"{block['id']}-after-pair", type="paragraph", text=after))
        return parts
    return [block]


def as_text(lines):
    if not lines:
        return ""
    chunks = [lines[0].text]
    for previous, line in zip(lines, lines[1:]):
        paragraph = (
            line.page != previous.page or line.column != previous.column
            or (line.box.y0 - previous.box.y0 > 25)
            or statement_marker(line.text) is not None
            or ASSERTION_REASON.match(line.text) is not None
            or bool(re.match(r"^(?:\d+[.)]|Statement \d|Which |How many |Select the |Choose the |In the light of )", line.text))
        )
        chunks.append(("\n" if paragraph else " ") + line.text)
    return "".join(chunks).strip()


def source_regions(lines):
    boxes = {}
    for line in lines:
        key = line.page, line.column
        if key in boxes:
            boxes[key].include_rect(line.box)
        else:
            boxes[key] = pdf.Rect(line.box)
    return [dict(page=page, bounds=list(bounds)) for (page, _), bounds in boxes.items()]


def crop_stem(doc, output, number, stem, images=None):
    regions = defaultdict(list)
    for line in stem:
        regions[(line.page, line.column)].append(line.box)
    for region, boxes in (images or {}).items():
        regions[region].extend(boxes)
    crops = []
    for i, ((page_number, _), boxes) in enumerate(regions.items()):
        rect = pdf.Rect(boxes[0])
        for box in boxes[1:]:
            rect.include_rect(box)
        page = doc[page_number - 1]
        rect = pdf.Rect(rect.x0 - 4, rect.y0 - 3, rect.x1 + 5, rect.y1 + 2) & page.rect
        file = f"page-{number}-{i + 1}.png"
        if output:
            scale = min(2, 2200 / max(rect.width, rect.height, 1))
            page.get_pixmap(matrix=pdf.Matrix(scale, scale), clip=rect * page.rotation_matrix, alpha=False).save(output / file)
        crops.append(dict(id=f"source-{i + 1}", type="source_crop", page=page_number, file=file,
                          alt=f"Original prompt layout for question {number}, PDF page {page_number}"))
    return crops


def embedded_prompt_images(stem, options, page_images, polity):
    regions = defaultdict(list)
    for line in stem:
        regions[(line.page, line.column)].append(line.box)
    first_option = options[0][1][0] if options else None
    images = {}
    for (page, column), boxes in regions.items():
        top = min(box.y0 for box in boxes)
        bottom = max(box.y1 for box in boxes)
        if first_option and (first_option.page, first_option.column) == (page, column):
            bottom = first_option.box.y0
        for image in page_images.get(page, []):
            # The verified Polity layout places question content inside one column.
            # Page-wide overlays such as the repeated watermark are not prompt images.
            within_column = not polity or (image.x0 >= 300 if column else image.x1 <= 300)
            if top <= image.y0 and image.y1 <= bottom and within_column:
                images.setdefault((page, column), []).append(image)
    return images


def option_images(doc, output, number, marker, next_marker, images, boundary, option_index):
    bottom = marker.box.y1 + 60
    if next_marker and (next_marker.page, next_marker.column) == (marker.page, marker.column):
        bottom = next_marker.box.y0
    blocks = []
    for image in images:
        same_column = boundary is None or (image.x0 >= boundary if marker.column else image.x1 <= boundary)
        if not same_column or image.y0 < marker.box.y0 - 3 or image.y1 > bottom:
            continue
        page = doc[marker.page - 1]
        rect = image & page.rect
        if rect.is_empty or len(blocks) == 5:
            continue
        index = len(blocks) + 1
        file = f"page-{number}-{100 + option_index * 10 + index}.png"
        if output:
            scale = min(2, 2200 / max(rect.width, rect.height, 1))
            page.get_pixmap(matrix=pdf.Matrix(scale, scale), clip=rect, alpha=False).save(output / file)
        blocks.append(dict(id=f"image-{index}", type="source_crop", page=marker.page, file=file,
                           alt=f"Source image {index} for option {option_index + 1}, page {marker.page}"))
    return blocks


def inside_table(line, box):
    # Use the line's center so glyphs from an adjacent prompt cannot move inside a cell.
    return box.contains(center(line.box))


def build_blocks(stem, layouts, *, passage=False):
    def paragraph(lines, block_id):
        if passage:
            return dict(id=f"shared-{block_id}", type="paragraph", style="passage",
                        text="\n".join(line.text for line in lines).strip())
        return dict(id=block_id, type="paragraph", text=as_text(lines))

    tables = {}
    for line in stem:
        for index, table in enumerate(layouts[line.page - 1].tables):
            if inside_table(line, table.box):
                tables[(line.page, index)] = table
    if not tables:
        return [paragraph(stem, "stem")]
    blocks = []
    text_lines = []
    emitted = set()

    def flush():
        if text_lines:
            blocks.append(paragraph(text_lines, f"stem-{len(blocks) + 1}"))
            text_lines.clear()

    for line in stem:
        match = next(((key, table) for key, table in tables.items() if key[0] == line.page
                      and inside_table(line, table.box)), None)
        if not match:
            text_lines.append(line)
        elif match[0] not in emitted:
            flush()
            key, table = match
            emitted.add(key)
            prefix = "shared-table" if passage else "table"
            blocks.append(dict(id=f"{prefix}-{key[0]}-{key[1] + 1}", type="table", page=line.page,
                               bounds=list(table.box), headers=table.headers, rows=table.rows,
                               **({"spans": table.spans} if table.spans else {})))
    flush()
    return blocks


EXPLICIT_CODE = re.compile(
    r"\b(?:test|paper|exam)\s+code\s*[:#-]?\s*"
    r"(?P<code>[A-Z0-9]+(?:[ \t]*[-_/][ \t]*[A-Z0-9]+)*)[ \t]*$",
    re.I,
)


def normalized_code(code):
    # Retain all alphabetic components. Only separators, case and numeric padding vary.
    return tuple(str(int(token)) if token.isdigit() else token.upper()
                 for token in re.findall(r"[A-Za-z]+|[0-9]+", code))


def cover_code(layouts, pattern):
    """Read an unambiguous code from either of the first two page headers."""
    codes = {}
    explicit = {}
    for layout in layouts[:2]:
        header = []
        for box, text in sorted(layout.lines, key=lambda pair: (round(pair[0].y0, 1), pair[0].x0))[:24]:
            text = unicodedata.normalize("NFKC", text).translate(str.maketrans("–—−", "---"))
            if COVER_BODY.match(text):
                break
            if header and box.y0 - header[-1][0].y1 > max(30, box.height * 2):
                header.clear()
            header.append((box, text))
            nearby = "\n".join(line for _, line in header[-3:])
            if pattern is PAPER_CODE and (label := EXPLICIT_CODE.search(nearby)):
                value = label["code"]
                if any(c.isdigit() for c in value) and len(value) <= 32:
                    explicit.setdefault(normalized_code(value), value)
            for match in pattern.finditer(nearby):
                code = "".join(match[1].split())
                codes.setdefault(int(code), code)
    codes = explicit or codes
    return next(iter(codes.values())) if len(codes) == 1 else None


def extract(paper: Path, key: Path | None, output: Path | None = None, stage=lambda _: None, *,
            explanation: Path | None = None, detailed: Path | None = None, answer_document: Path | None = None,
            checkpoint: Path | None = None, warn=lambda _: None):
    def open_source(path, label):
        stage(f"Opening {label}")
        return open_paper(path)

    stage("Reading paper layout and answer key")
    detailed = answer_document or detailed
    with (open_source(paper, "questions PDF") as doc,
          (open_source(key, "answer key PDF") if key else nullcontext()) as key_doc,
          (open_source(detailed, "answers PDF") if detailed else nullcontext()) as detailed_doc):
        layouts = read_layouts(doc, "paper", stage, checkpoint=checkpoint)
        key_start = next((index for index, layout in enumerate(layouts[1:], 1)
                          if layout.lines and ANSWER_KEY_HEADING.fullmatch(layout.lines[0][1])), None)
        embedded_key = normalize_answer_rows(layouts[key_start:]) if key_start else []
        if key_start:
            layouts = layouts[:key_start]
        cover = " ".join(text for _, text in layouts[0].lines)
        cover_title = cover.upper()
        if subject := cover_subject(layouts[0]):
            stage(f"Read cover subject · {subject}")
        vision_code = cover_code(layouts[:1], VISION_TEST_CODE) if "www.visionias.in" in cover.lower() else None
        vision = bool(vision_code and "TEST BOOKLET" in cover_title and len(layouts) > 1
                      and not any(page.scanned for page in layouts))
        if vision:
            # This booklet has a fixed two-column grid. Its full-width grid and watermark are not question tables.
            for layout in layouts:
                layout.tables = [table for table in layout.tables if not table.box.x0 < 316 < table.box.x1]
                layout.unresolved_tables = [box for box in layout.unresolved_tables or [] if not box.x0 < 316 < box.x1]
        detailed_solutions = {}
        detailed_layouts = []
        detailed_body = []
        detailed_key_scanned = False
        if detailed_doc is not None:
            detailed_pages = read_layouts(detailed_doc, "detailed answers", stage, include_tables=False, checkpoint=checkpoint)
            pattern = VISION_TEST_CODE if vision_code else PAPER_CODE
            paper_code = cover_code(layouts, pattern)
            solution_code = cover_code(detailed_pages, pattern)
            if paper_code and solution_code and normalized_code(paper_code) != normalized_code(solution_code):
                warn(f"Question paper: {paper_code}. Answers PDF: {solution_code}.")
            section_types = {text.split()[0].lower() for layout in layouts for box, text in layout.lines
                             if section_heading(text, box, layout)}
            detailed_body = answer_body(detailed_pages)
            detailed_layouts, detailed_solutions = read_detailed_answers(
                detailed_doc, detailed_body, allow_key_only=answer_document is not None,
                section_types=section_types,
            )
            if answer_document:
                detailed_layouts = normalize_answer_rows(detailed_layouts)
            detailed_key_scanned = any(layout.scanned and layout.lines for layout in detailed_layouts)
        if key_doc is not None:
            key_layouts = normalize_answer_rows(answer_body(read_layouts(key_doc, "answer key", stage, include_tables=False, checkpoint=checkpoint)))
        elif detailed_doc is not None:
            key_layouts = detailed_layouts
        else:
            if not embedded_key:
                raise DocumentError("For a combined PDF, place an Answer Key heading at the start of a separate page, or upload a separate answer key.")
            key_layouts = embedded_key
        stage("Matching paper and answer layouts")
        masthead = " ".join(text for box, text in layouts[1].lines if box.y0 < 46 or box.y0 > 795) if len(layouts) > 1 else ""
        # These Polity papers share the same cover and column margins.
        polity_code = re.search(r"\bpolity\s*[-–]\s*pt\s*[-–]\s*(0[123])\b", masthead, re.I)
        polity = (
            polity_code is not None
            and len(layouts) == POLITY_PAGES_BY_CODE[polity_code[1]]
            and "POLITY" in cover_title
            and "vajiram" in masthead.lower()
        )
        expected_tables = POLITY_TABLES_BY_CODE[polity_code[1]] if polity else set()
        paper_variants = booklet_labels(layouts)
        key_variants = booklet_labels(key_layouts)
        booklet = next(iter(paper_variants)) if len(paper_variants) == 1 else None
        written_entries = defaultdict(set)
        answers = read_key(key_layouts, booklet, written_entries=written_entries)
        if detailed_body:
            read_key(detailed_body, booklet, written_entries=written_entries)
        vajiram_grid = not polity and verified_vajiram_grid(layouts, cover, answers)
        # Preserve section/booklet context while determining which entries actually required OCR.
        native_keys = read_key([replace(layout, lines=[(box, text) for box, text in layout.lines
                               if not layout.scanned or SECTION.fullmatch(text) or BOOKLET.fullmatch(text)])
                               for layout in key_layouts], booklet)
        detailed_key = read_key(detailed_layouts, booklet) if detailed_solutions else {}
        page_images = {}
        for page, layout in zip(doc, layouts):
            if layout.scanned or page.rotation:
                continue
            boxes = [pdf.Rect(item["bbox"]) for item in page.get_image_info()]
            if not polity:
                table_bounds = [table.box for table in layout.tables] + (layout.unresolved_tables or [])
                boxes.extend(box for box in page.cluster_drawings(x_tolerance=8, y_tolerance=8)
                             if not any(table.intersects(box) for table in table_bounds))
            page_images[page.number + 1] = [
                box for box in boxes if box.width >= 32 and box.height >= 32 and box.get_area() < page.rect.get_area() * 0.7
            ]
        segments = []
        current = None
        # When the explicitly marked questions account for the whole numbered
        # key, bare numbers are subordinate statements, even at the same margin.
        explicit_numbers = [int(match[1]) for layout in layouts for _, text in layout.lines
                            if text.lower().startswith("q") and (match := question_heading(text, layout.scanned))]
        front_text = " ".join(text for layout in layouts[:2] for _, text in layout.lines)
        declared = re.search(r"\b(?:booklet|paper)\s+contains\s+(\d{1,3})\s+(?:items|questions)\b", front_text, re.I)
        unique_numbers = set(explicit_numbers)
        complete_declaration = bool(declared and unique_numbers == set(range(1, int(declared[1]) + 1)))
        explicit_only = (len(explicit_numbers) >= 2 and len(unique_numbers) == len(explicit_numbers)
                         and (complete_declaration or {("", n) for n in unique_numbers} == set(answers)))
        columns = {} if polity or vision or vajiram_grid else {
            page.number + 1: margins for page, layout in zip(doc, layouts)
            if (margins := column_margins(page, layout, explicit_only))
        }
        grid = (28, 304) if vajiram_grid else verified_booklet_columns(layouts, cover, answers)
        if grid:
            columns.update({n: grid for n in range(2, len(layouts) + 1)})
        lines = list(read_lines(doc, layouts, polity, stage, columns, checkpoint, vision=vision, vajiram_grid=vajiram_grid))
        lines = exclude_rough_work(lines)
        if not (polity or vision or vajiram_grid):
            lines = prepare_generic_lines(lines, doc, layouts)
        before = len(lines)
        expected_first = 1 if declared else None
        lines = trim_exam_preamble(lines, layouts, expected_first)
        if len(lines) < before:
            stage(f"Reviewed exam instructions. Question content starts on PDF page {lines[0].page}")
        stage("Finding numbered questions in the questions PDF")
        if not lines:
            raise DocumentError("No legible question text was recognized in this PDF.")
        if len(lines) > 25000:
            raise DocumentError("Document exceeds the text-processing limit.")
        anchors = defaultdict(list)
        for line in lines:
            if not line.prompt_table and not line.column and (not explicit_only or line.text.lower().startswith("q")) and question_heading(line.text, layouts[line.page - 1].scanned):
                anchors[line.page].append(line.box.x0)
        left = min((x for margin in anchors.values() for x in margin), default=0)
        page_left = {page: left if any(abs(x - left) <= 5 for x in margins) else min(margins)
                     for page, margins in anchors.items()}
        section = ""
        passages = []
        active_passage = None
        statement_number = 0
        for line in lines:
            layout = layouts[line.page - 1]
            if active_passage is not None and (
                any(inside_table(line, table.box) for table in layout.tables)
                or any(inside_table(line, box) for box in layout.unresolved_tables or [])
            ):
                active_passage[3].append(line)
                continue
            if current and line.prompt_table:
                current[2].append(line)
                continue
            if not polity and BOOKLET.fullmatch(line.text):
                continue
            if not polity and (marker := section_heading(line.text, line.box, layout)):
                section, current, active_passage = marker[1].casefold(), None, None
                continue
            if not polity and (marker := PASSAGE.match(line.text)):
                heading = [replace(line, text=marker[3])] if marker[3] else []
                active_passage = (section, int(marker[1]), int(marker[2]), heading)
                passages.append(active_passage)
                current = None
                continue
            match = question_heading(line.text, layout.scanned)
            if polity:
                margin = 304 if line.column else 28
            elif vision:
                margin = 324 if line.column else 54
            else:
                margin = columns.get(line.page, (page_left.get(line.page, left),))[line.column]
            at_margin = -5 <= line.box.x0 - margin <= (20 if vision else 5)
            if current and match and not line.text.lower().startswith("q") and current[2]:
                previous_text = current[2][-1].text
                if ((statement_number or re.search(r"(?:following|statements|pairs|items)\s*:\s*$", previous_text, re.I))
                        and int(match[1]) == statement_number + 1):
                    current[2].append(line)
                    statement_number += 1
                    continue
            if GENERIC_OPTION.match(line.text) and not match:
                statement_number = 0
            if match and at_margin and (not explicit_only or line.text.lower().startswith("q")):
                statement_number = 0
                current = ((section, int(match[1])), line.page, [])
                active_passage = None
                segments.append(current)
                if match[2]:
                    current[2].append(Line(line.page, line.column, line.box, match[2]))
            elif current:
                current[2].append(line)
            elif active_passage is not None:
                active_passage[3].append(line)
        if not segments:
            raise DocumentError("No numbered questions were found in a supported layout.")
        numbering = [number for number, _, _ in segments]
        grid_verified = bool(grid and numbering == [("", n) for n in range(1, len(answers) + 1)]
                             and set(numbering) == set(answers))
        repeated = {source for source, count in Counter(numbering).items() if count > 1}
        global_issues = []
        if key_variants and booklet not in key_variants:
            global_issues.append("The answer key booklet could not be matched to the question paper.")
        if declared and len(numbering) != int(declared[1]):
            global_issues.append(f"The booklet declares {declared[1]} questions, but {len(numbering)} were extracted.")
        paper_numbers = set(numbering)
        if set(answers) - paper_numbers:
            global_issues.append("Question numbering and the answer key differ. Verify the paper against the source.")
        if not key and not detailed:
            global_issues.append("The answer key came from the combined PDF. Verify the answers before publishing.")
        if detailed_solutions:
            solution_numbers = set(detailed_solutions)
            if solution_numbers - paper_numbers:
                global_issues.append("Detailed explanation numbering does not match the question paper.")

        explanations = {}
        if explanation:
            try:
                explanations, scanned_explanations = read_explanations(explanation, stage, checkpoint)
                if scanned_explanations:
                    global_issues.append("Explanations were read using OCR. Verify the imported text against its source.")
                if not explanations or explanations.keys() - set(numbering):
                    global_issues.append("Some numbered explanations could not be matched. Compare the explanation PDF before publishing.")
            except (ValueError, pdf.FileDataError):
                global_issues.append("The optional explanation PDF could not be read. Compare it with the drafts before publishing.")
        stage("Mapping answers and validating drafts")
        items = []
        fixed_options = polity or vision
        renumber = len({number for _, number in numbering}) != len(numbering)
        occurrences = Counter()
        recovered_solutions = defaultdict(list)
        reprinted_key_only = not key_doc and all(box.is_empty for layout in detailed_layouts for box, _ in layout.lines)
        for segment_index, (source, page, content) in enumerate(segments):
            if segment_index % 5 == 0:
                stage(f"Validating question {segment_index + 1} of {len(segments)}")
            section, original_number = source
            occurrences[source] += 1
            number = segment_index + 1 if renumber else original_number
            stem = []
            options = []
            option_kind = None
            explicit_options = False
            choice_start = None if fixed_options else answer_choice_boundary(
                [line.text if not line.prompt_table else "" for line in content])
            # A complete lower-case a) ... d) run distinguishes the answer
            # choices from numbered statements and upper-case table row labels.
            bracket_choices = [m[1] for line in content[choice_start or 0:]
                               if not line.prompt_table and (m := re.match(r"^\(?([a-l])\)\s*", line.text))]
            bracket_run = (len(bracket_choices) >= 2 and
                           bracket_choices == list("abcdefghijkl"[:len(bracket_choices)]))
            for index, line in enumerate(content):
                if not fixed_options and CHOICES_HEADING.fullmatch(line.text):
                    explicit_options = True
                    continue
                if choice_start is not None and index < choice_start:
                    stem.append(line)
                    continue
                if line.prompt_table and not options:
                    stem.append(line)
                    continue
                marker = (OPTION if fixed_options else GENERIC_OPTION).match(line.text)
                option_margin = (328 if line.column else 52) if polity else (360 if line.column else 90) if vision else None
                if bracket_run and not fixed_options and not re.match(r"^\(?[a-l]\)\s*", line.text):
                    marker = None
                if marker and not fixed_options:
                    label = marker[1] or marker[2]
                    special = special_option(label)
                    if special and (option_kind in ("numeric", "roman") or not options):
                        kind, ordinal = special
                        indented = line.box.x0 > (content[0].box.x0 + 4)
                        if ordinal != len(options) + 1 or (not options and not (explicit_options or indented or (kind == "numeric" and marker[1]))):
                            marker = None
                        elif option_kind is None:
                            option_kind = kind
                    elif len(label) != 1 or option_kind in ("numeric", "roman"):
                        marker = None
                    else:
                        option_kind = "alphabetic"
                if marker and (option_margin is None or abs(line.box.x0 - option_margin) <= 5):
                    letter, text = (marker[1], marker[2]) if fixed_options else (marker[1] or marker[2], marker[3])
                    options.append((letter.lower(), [Line(line.page, line.column, line.box, text)]))
                elif options:
                    options[-1][1].append(line)
                else:
                    stem.append(line)
            choices = [Choice(id=letter, label=letter.upper(), text=as_text(parts)).model_dump() for letter, parts in options]
            # A generic option needs a clear visual region bounded by its source marker.
            if not polity:
                for index, (choice, (_, parts)) in enumerate(zip(choices, options)):
                    marker = parts[0]
                    next_marker = options[index + 1][1][0] if index + 1 < len(options) else None
                    if next_marker is None and segment_index + 1 < len(segments):
                        next_marker = next(iter(segments[segment_index + 1][2]), None)
                    boundary = 316 if vision else columns[marker.page][1] - 8 if marker.page in columns else None
                    blocks = option_images(doc, output, number, marker, next_marker,
                                           page_images.get(marker.page, []), boundary, index)
                    if blocks:
                        choice["blocks"] = blocks
                        choice["text"] = choice["text"] or f"Image option {choice['label']}"
            option_ids = {option["id"] for option in choices}
            boolean_options = {option["text"].strip().lower(): option["id"] for option in choices}
            is_boolean = len(choices) == len(option_ids) == 2 and boolean_options.keys() == {"true", "false"}
            ambiguous_number = source in repeated
            candidates = set() if ambiguous_number else answers[source]
            if is_boolean:
                candidates = resolve_boolean_labels(candidates, boolean_options)
            text_verified = False
            detail_issues = []
            answer_crops = []
            if ambiguous_number and reprinted_key_only:
                paper_prompt = " ".join(as_text(stem).split())
                paper_options = tuple((c["id"], " ".join(c["text"].split())) for c in choices)
                matches = [solution for solution in detailed_solutions.get(source, [])
                           if solution.reprinted_prompt and solution.reprinted_prompt == paper_prompt
                           and solution.reprinted_options == paper_options and not solution.incomplete
                           and all(not detailed_pages[region["page"] - 1].scanned for region in solution.crops)
                           and not detailed_pages[solution.page - 1].scanned]
                if len(matches) == 1:
                    solution = matches[0]
                    candidates = read_key([Layout([(pdf.Rect(), f"{original_number}. {solution.answer}")], [])]).get(("", original_number), set())
                    if solution.answer and len(candidates) == 1 and None not in candidates:
                        recovered_solutions[id(solution)].append(len(items))
                        text_verified = True
                        answer_crops = render_solution(detailed_doc, output, number, solution.crops)
            if ambiguous_number and not text_verified:
                detail_issues.append(f"Question {original_number} appears more than once in the same section. Its answer cannot be matched uniquely.")
            elif not ambiguous_number and detailed_solutions:
                matched = detailed_solutions.get(source, [])
                solution = matched[0] if len(matched) == 1 else None
                official = detailed_key.get(source, set())
                if solution:
                    if solution.reprinted_options:
                        paper_options = tuple((c["id"], " ".join(c["text"].split())) for c in choices)
                        same_options = paper_options == solution.reprinted_options
                        same_prompt = " ".join(as_text(stem).split()) == solution.reprinted_prompt
                        text_verified = same_options and same_prompt and not detailed_pages[solution.page - 1].scanned
                        reordered = (not same_options and sorted(t for _, t in paper_options)
                                     == sorted(t for _, t in solution.reprinted_options))
                        choice_mismatch = reordered or (solution.answer_from_text and not text_verified)
                    if detailed_pages[solution.page - 1].scanned:
                        detail_issues.append("Detailed answer headings were read using OCR. Verify the key and explanation crops.")
                    key_only = solution.explicit_label and not solution.explained and not solution.incomplete
                    answer_crops = [] if key_only else render_solution(detailed_doc, output, number, solution.crops)
                    marker = f"{original_number}. {solution.answer}"
                    inline = official if solution.key_from_summary else read_key(
                        [type(key_layouts[0])([(pdf.Rect(), marker)], [])]
                    ).get(("", original_number), set())
                    if is_boolean:
                        official = resolve_boolean_labels(official, boolean_options)
                        inline = resolve_boolean_labels(inline, boolean_options)
                    if detailed_key_scanned and not solution.key_from_summary:
                        allowed_labels = option_ids | (boolean_options.keys() if is_boolean else set())
                        official = {entry for entry in official if entry and entry.issubset(allowed_labels)}
                        if not official:
                            detail_issues.append("The scanned key entry is unreadable. Verify the answer from the detailed explanation against the original PDF.")
                            official = inline
                        if key_doc is None:
                            candidates = official
                    if solution.reprinted_options and choice_mismatch:
                        candidates = set()
                        detail_issues.append("The printed solution choices could not be matched to the paper in source order.")
                    if len(inline) != 1 or None in inline or inline != official or candidates != official:
                        detail_issues.append("The answer key and detailed answer disagree or are incomplete. Verify the correct option against the PDFs.")
                        candidates = set()
                    if not key_only and (not solution.explained or not solution.crops or solution.incomplete):
                        detail_issues.append("The detailed explanation region needs verification.")
                elif matched or not answer_document:
                    detail_issues.append("No unique detailed explanation was mapped to this question.")
                    candidates = set()

            selected = next(iter(candidates)) if len(candidates) == 1 else None
            interaction = "true_false" if is_boolean else "single_choice"
            answer = None
            issues = [*global_issues, *detail_issues]
            explanation_text = ""
            if not ambiguous_number and (entries := explanations.get(source)):
                text = "\n".join(entries[0]).strip()
                if len(entries) == 1 and 0 < len(text) <= 8000:
                    explanation_text = text
                    issues.append("Verify the imported explanation against its source.")
                else:
                    issues.append("The explanation is ambiguous, empty, or too long. Review the source PDF.")
            shared = next((parts for group, first, last, parts in passages
                           if group == section and first <= original_number <= last and parts), [])
            source_pages = {page, *(line.page for line in content), *(line.page for line in shared)}
            page_layouts = [layouts[index - 1] for index in source_pages]
            inferred_columns = any(index in columns for index in source_pages)
            if not (polity or vision or grid_verified or text_verified):
                issues.append("Layout has no verified profile. Compare the draft with the source before publishing.")
            if inferred_columns and not (grid_verified or text_verified):
                issues.append("An inferred two-column reading order needs source verification.")
            if any(choice.get("blocks") for choice in choices):
                issues.append("Answer options include source images. Verify each image and its description before publishing.")
            if any(layout.scanned for layout in page_layouts):
                issues.append("Question text was read using OCR. Verify it against the source page.")
                if any(layout.uncertain_words for layout in page_layouts):
                    issues.append("OCR detected low-confidence words on a source page.")
            if any(layout.scanned for layout in key_layouts) and (not native_keys.get(source) or native_keys[source] != answers[source]):
                issues.append("The answer key was read using OCR. Verify the selected answer against the key.")
            requested = REQUIRED_SELECTIONS.search(as_text(stem))
            if requested and not is_boolean:
                token = requested[1].lower()
                required = int(token) if token.isdecimal() else {"two": 2, "three": 3, "four": 4}[token]
                interaction = "multiple_choice"
                if selected and len(selected) != required:
                    issues.append(f"The question asks for {required} selections, but the key lists {len(selected)}. Verify the answer set.")
                    selected = None
            duplicate_labels = len(option_ids) != len(choices)
            if duplicate_labels or not selected or not selected.issubset(option_ids) or (is_boolean and len(selected) != 1):
                issues.append("Missing or conflicting official answer.")
            elif len(selected) == 1:
                answer = next(iter(selected))
            else:
                interaction = "multiple_choice"
                answer = [option["id"] for option in choices if option["id"] in selected]
                issues.append("The key lists multiple correct options. Verify the full answer set against the source.")
            written = WRITTEN_PROMPT.match(as_text(stem)) if not choices else None
            if written:
                interaction = WRITTEN_FORMATS[written[1].lower()]
                entries = written_entries.get(source, set())
                rules = {written_rule(interaction, entry) for entry in entries}
                answer = next(iter(rules)) if not ambiguous_number and len(rules) == 1 else None
                if answer:
                    issues = [issue for issue in issues if issue != "Missing or conflicting official answer."]
                else:
                    issues.append("The written answer key is missing, conflicting, or has an unsupported format.")
            if not written and (len(choices) < 2 or duplicate_labels or any(not c["text"] for c in choices)):
                issues.append("Option boundaries need review.")
            if (fixed_options or grid_verified) and [choice["id"] for choice in choices] != list("abcd"):
                issues.append("Expected four options in source order.")
            if not as_text(stem):
                issues.append("Question text is missing.")
            blocks = build_blocks(stem, layouts)
            if shared:
                passage_blocks = build_blocks(shared, layouts, passage=True)
                blocks = passage_blocks + blocks
                if any(inside_table(line, box) for line in shared
                       for box in layouts[line.page - 1].unresolved_tables or []):
                    issues.append("A table in the shared passage needs review against the original PDF.")
            blocks = [part for block in blocks for part in structure_assertion_reason(block)]
            blocks = [part for block in blocks for part in structure_statements(block)]
            structured = any(block["type"] == "table" for block in blocks)
            images = embedded_prompt_images(stem, options, page_images, polity)
            visual_regions = defaultdict(list, images)
            unresolved = False
            for line in stem:
                layout = layouts[line.page - 1]
                for box in layout.unresolved_tables or []:
                    if inside_table(line, box):
                        unresolved = True
                        visual_regions[(line.page, line.column)].append(box)
                for table in layout.tables:
                    if inside_table(line, table.box):
                        visual_regions[(line.page, line.column)].append(table.box)
            if unresolved or (number in expected_tables and not structured):
                issues.append("A table could not be structured safely. Compare the original layout before publishing.")
            visual_math = not polity and any(re.search(r"[∫∑√≈≠≤≥]", line.text) for line in stem)
            if visual_math:
                issues.append("Check mathematical notation against the original PDF region.")
            if stem and (images or visual_math or structured or unresolved or inferred_columns or number in expected_tables or any(layout.scanned for layout in page_layouts)):
                crops = crop_stem(doc, output, number, stem, visual_regions)
                if not images and not visual_math and not unresolved and (structured or inferred_columns or any(layout.scanned for layout in page_layouts)):
                    for crop in crops:
                        crop["reference"] = True
                blocks.extend(crops)
            regions = source_regions(content)
            regions.extend(source_regions(shared)[:max(0, 100 - len(regions))])
            label = f"Section {section.upper()} · Question {original_number}" if section else f"Question {original_number}"
            if ambiguous_number:
                label += f" · Occurrence {occurrences[source]}"
            items.append((number, page, dict(version=1, interaction=interaction, blocks=blocks,
                                              options=choices, answer=answer, explanation=explanation_text,
                                              sourceRegions=regions,
                                              **({"explanationCrops": answer_crops} if answer_crops else {}),
                                              **({"sourceLabel": label} if section or ambiguous_number else {})), issues))
        for indices in recovered_solutions.values():
            if len(indices) > 1:
                for index in indices:
                    _, _, draft, issues = items[index]
                    draft["answer"] = None
                    draft.pop("explanationCrops", None)
                    issues.append("Multiple questions match the same reprinted solution. Verify each answer against the original PDF.")
        stage("Saving extracted drafts")
        return items

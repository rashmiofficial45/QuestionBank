"""Read numbered solutions without reconstructing their visual content."""
from collections import defaultdict
from dataclasses import dataclass, field
import re

import pymupdf as pdf

from diagnostics import DocumentError


SECTION = re.compile(r"^(?:section|part)\s+([a-z]|[ivx]{1,4}|\d{1,2})(?:\s*[:.\-–]\s*.*)?$", re.I)
QUESTION_HEADING = re.compile(r"^Q(?:uestion)?\.?\s*(\d{1,3})\s*[.):]?$", re.I)
OCR_QUESTION_HEADING = re.compile(r"^Q\s*([0-9IlOS]{1,3})\s*[.):]$")
OCR_DIGITS = str.maketrans({"I": "1", "l": "1", "O": "0", "S": "5"})
ANSWER_PREFIX = r"(?:correct\s+)?ans(?:wers?)?\.?\s*(?:[):=–—-]|\bis\b\s*:?)\s*(?:options?\s+)?"
ANSWER_HEADING = re.compile(rf"^{ANSWER_PREFIX}(.*?)$", re.I)
EXPLANATION_HEADING = re.compile(r"^(?:Detailed\s+)?Exp(?:lanation)?\.?\s*[):]", re.I)
CHOICES_HEADING = re.compile(r"^(?:answer\s+|response\s+)?(?:options|choices)\s*:?$", re.I)
CHOICE_CUE = re.compile(
    r"^(?:(?:select|choose|mark)\b.+\b(?:given below|from the following (?:choices|options))\s*[:.?]?"
    r"|(?:which|how many)\b.+\b(?:above|these statements|these pairs)\b.*\?)$", re.I)
LABELED_CHOICE = re.compile(r"^\(?([a-l])[.)](?:\s+|$)", re.I)
KEY_TITLE = re.compile(r"\banswer\s+key\s*:?\s*$", re.I)
KEY_CONTEXT = re.compile(r"^(?:(?:test\s+)?booklet|section|part)\b", re.I)
INLINE_TITLE = re.compile(r"^answers\s*(?:&|and)\s*explanations$", re.I)
INLINE_LABEL = r"(?:\([A-L]\)|[A-L])"
INLINE_HEADING = re.compile(rf"^Q(?:uestion)?\s*(\d{{1,3}})[.)]\s+({INLINE_LABEL}(?:\s*(?:,\s*(?:and\b)?|&|\+|\band\b)\s*{INLINE_LABEL})*)$", re.I)
# Wider labels are accepted only after an explicit answer marker.
ANSWER_TOKEN = r"(?:true|false|viii|vii|iii|ii|iv|vi|ix|[ivx]|[A-L]|[1-9][0-9]?)"
ANSWER_LABEL = rf"(?:\(\s*{ANSWER_TOKEN}\s*\)|{ANSWER_TOKEN})"
LABELED_ENTRY = re.compile(
    rf"^(?:Q(?:uestion)?\.?\s*)?(\d{{1,3}})[.):\s-]+{ANSWER_PREFIX}"
    rf"({ANSWER_LABEL}(?:\s*(?:,\s*(?:and\b)?|&|\+|\band\b)\s*{ANSWER_LABEL})*)"
    r"(?:\s*[.;–—-]?\s*Explanation\s*:\s*(.+))?$", re.I,
)
EXPLANATION_TITLE = re.compile(r"^(?:detailed\s+|answer\s+)?explanations\s*:?$", re.I)
NUMBERED_EXPLANATION = re.compile(r"^(?:Explanation\s+(\d{1,3})\s*[:.]|(?:Q(?:uestion)?\s*)?(\d{1,3})[.):]\s*Explanation\s*:)", re.I)
NUMBERED_ENTRY = re.compile(r"^(?:Q(?:uestion)?\s*)?(\d{1,3})[.):](?:\s+.*)?$", re.I)
SOLUTION_BOUNDARIES = (QUESTION_HEADING, INLINE_HEADING, LABELED_ENTRY, NUMBERED_EXPLANATION, EXPLANATION_TITLE, SECTION)
VISION_TEST_CODE = re.compile(r"\btest\s*[-–—]\s*(\d{4,6})\b", re.I)
VISION_COPYRIGHT = re.compile(r"^Copyright\s+©\s+by\s+Vision\s+IAS\b", re.I)


def booklet_body_bounds(layout, height):
    """Use the printed ForumIAS masthead and footer to delimit the page body."""
    header = [box.y1 for box, text in layout.lines if box.y0 < height * .12 and re.search(r"\bTest(?: Code)?\s*:", text, re.I) and ("PTS" in text or "RankForge" in text or "FRC" in text)]
    footer = [box.y0 for box, text in layout.lines if box.y0 > height * .8 and text.startswith("Forum Learning Centre:")]
    return (max(header) + 1, min(footer) - 1) if header and footer else (0, height)


@dataclass
class Solution:
    number: int
    page: int
    top: float
    answer: str = ""
    explained: bool = False
    incomplete: bool = False
    crops: list[dict] = field(default_factory=list)
    alternate_number: int | None = None
    inline: bool = False
    key_from_summary: bool = False
    explicit_label: bool = False
    section: str = ""
    crop_start: tuple[int, float] | None = None
    reprinted_prompt: str = ""
    reprinted_options: tuple[tuple[str, str], ...] = ()
    answer_from_text: bool = False


# A conclusion identifies option labels. Numbered statements inside an option
# (for example, "1 and 3 only") are part of the option text.
OPTION_LIST = rf"{INLINE_LABEL}(?:\s*(?:,\s*(?:and\s+)?|&|\+|\band\b)\s*{INLINE_LABEL})*"
WORKED_CONCLUSION = re.compile(
    rf"(?:(?:^|[.!?]\s+|\b(?:so|therefore|hence|thus)[,:]?\s+)(?:both\s+)?options?\s+"
    rf"(?P<before>{OPTION_LIST})\s+(?:is|are)\s+correct(?=\s*(?:[.!?](?:\s|$)|$))|"
    rf"\bcorrect\s+(?:options?|answers?)\s*(?:are|is|:)\s*(?:options?\s+)?(?P<after>{OPTION_LIST})"
    rf"(?=\s*(?:[.!?](?:\s|$)|$)))", re.I)
MULTI_PROMPT = re.compile(r"\b(?:select|choose|mark|tick)\s+(?:all\b|(?:any\s+)?(?:two|three|four|[2-9])\b)"
                         r"|\b(?:multiple (?:answers?|options?) (?:may be|are) correct|more than one "
                         r"(?:answer|option) (?:may be|is) correct)\b", re.I)


def worked_selection(body, prompt, bold_labels, available):
    conclusions = set()
    for match in WORKED_CONCLUSION.finditer(body):
        labels = re.findall(r"\b[a-l]\b", (match["before"] or match["after"]).lower())
        if len(labels) != len(set(labels)):
            return set()
        conclusions.add(frozenset(labels))
    # All labels styled alike give no visual evidence about correctness.
    emphasis = bold_labels if bold_labels != available else set()
    if conclusions:
        if len(conclusions) != 1:
            return set()
        printed = conclusions.pop()
        return printed if printed <= available and (not emphasis or emphasis == printed) else set()
    if re.search(r"\bcorrect (?:options?|answers?)\s*(?:are|is|:)", body, re.I):
        return set()
    if len(emphasis) == 1 or MULTI_PROMPT.search(prompt):
        return emphasis
    return set()


def worked_answer_sheet(doc, layouts):
    # Some solution books reprint the full MCQ, emphasize the correct labels, then
    # print EXPLANATION on its own line. Keep these regions separate.
    rows = [(page, box, text) for page, layout in enumerate(layouts, 1)
            for box, text in sorted(layout.lines, key=lambda pair: (round(pair[0].y0, 1), pair[0].x0))]
    headings = [i for i, (_, _, text) in enumerate(rows) if re.fullmatch(r"explanation\s*:", text, re.I)]
    if not headings:
        return None
    sections = []
    previous = -1
    for explanation in headings:
        margin = rows[explanation][1].x0
        start = next((i for i in range(explanation - 1, previous, -1)
                      if abs(rows[i][1].x0 - margin) < 4 and re.match(r"^\d{1,3}[.)]\s+\S", rows[i][2])), None)
        if start is None:
            return None
        choices = [(p, b, m[1].lower()) for p, b, t in rows[start + 1:explanation]
                   if (m := re.match(r"^\(([a-l])\)(?:\s|$)", t, re.I))]
        if len(choices) < 2 or [v for _, _, v in choices] != list("abcdefghijkl"[:len(choices)]):
            return None
        sections.append((start, choices, explanation))
        previous = explanation
    if any(KEY_TITLE.search(text) or re.match(r"^(?:Q\.?\s*)?\d{1,3}[.)]\s*\(?[a-l]\b", text, re.I)
           for _, _, text in rows[:sections[0][0]]):
        # A separate official key must go through the existing conflict checks.
        return None
    bold = {}
    keys = []
    solutions = defaultdict(list)
    for pos, (start, choices, explanation) in enumerate(sections):
        stop = sections[pos + 1][0] if pos + 1 < len(sections) else len(rows)
        number = int(re.match(r"\d+", rows[start][2])[0])
        page, box, _ = rows[explanation]
        solution = Solution(number, page, box.y0, explained=True)
        selected = set()
        for pg, region, label in choices:
            if pg not in bold:
                bold[pg] = [(pdf.Rect(span["bbox"]), span["text"].strip().lower())
                            for block in doc[pg - 1].get_text("dict", flags=pdf.TEXTFLAGS_DICT & ~pdf.TEXT_PRESERVE_IMAGES)["blocks"]
                            for line in block.get("lines", []) for span in line["spans"] if span["flags"] & 16]
            if any(abs(region.x0 - b.x0) < 2 and abs(region.y0 - b.y0) < 3
                   and t.startswith(f"({label})") for b, t in bold[pg]):
                selected.add(label)
        body = " ".join(t for _, _, t in rows[explanation + 1:stop])
        first_label = next(i for i in range(start + 1, explanation)
                           if re.match(r"^\([a-l]\)(?:\s|$)", rows[i][2], re.I))
        prompt = " ".join(t for _, _, t in rows[start:first_label])
        selection = worked_selection(body, prompt, selected, {label for _, _, label in choices})
        if selection:
            solution.answer = ", ".join(label for _, _, label in choices if label in selection)
            keys.append((box, f"{number}. {solution.answer}"))
        # Bound the crop by actual explanation lines, omitting isolated folios.
        pages = set()
        for pg, region, text in rows[explanation:stop]:
            if text.isdecimal() and region.y0 > doc[pg - 1].rect.height * .90:
                continue
            pages.add(pg)
        for pg in sorted(pages):
            top = box.y0 - 2 if pg == page else 0
            bottom = rows[stop][1].y0 - 2 if stop < len(rows) and rows[stop][0] == pg else doc[pg - 1].rect.height
            solution.crops.append(dict(page=pg, bounds=(0, max(0, top), doc[pg - 1].rect.width, bottom)))
        solutions[("", number)].append(solution)
    return [type(layouts[0])(keys, [], any(layout.scanned for layout in layouts))], solutions


def answer_choice_boundary(texts):
    """Find a repeated A/B sequence introduced by an explicit answer cue."""
    seen = set()
    markers = [(index, label[1].lower()) for index, text in enumerate(texts)
               if (label := LABELED_CHOICE.match(text))]
    for (index, label), (_, next_label) in zip(markers, markers[1:]):
        if label == "a" and next_label == "b" and {"a", "b"} <= seen:
            previous = texts[index - 1]
            if CHOICES_HEADING.fullmatch(previous) or any(
                CHOICE_CUE.fullmatch(" ".join(texts[start:index]))
                for start in range(max(0, index - 3), index)
            ):
                return index
        seen.add(label)
    return None


def reprinted_solutions(layouts):
    """Bind explicit answers to the preceding reprinted MCQ across page breaks."""
    rows = [(page, box, text) for page, layout in enumerate(layouts, 1)
            for box, text in sorted(layout.lines, key=lambda line: (round(line[0].y0, 1), line[0].x0))]
    question = re.compile(r"^Q(?:uestion)?\.?\s*(?:No\.?\s*)?(\d{1,3})(?:[.):]\s*|\s+|$)(.*)$", re.I)
    choice = re.compile(r"^\(?([a-l])[.)](?:\s+(.*)|$)$", re.I)
    starts = [(i, match) for i, (_, _, text) in enumerate(rows) if (match := question.match(text))]
    results = {}
    for pos, (start, heading) in enumerate(starts):
        stop = starts[pos + 1][0] if pos + 1 < len(starts) else len(rows)
        block = rows[start + 1:stop]
        markers = [(i, marker[1]) for i, (_, _, text) in enumerate(block)
                   if (marker := ANSWER_HEADING.fullmatch(text))]
        if not markers:
            continue
        index, answer = markers[0]
        parts = [heading[2]]
        prompt = parts
        options = []
        body = [text for _, _, text in block[:index]]
        choice_start = answer_choice_boundary(body) or 0
        for i, text in enumerate(body):
            if CHOICES_HEADING.fullmatch(text):
                continue
            if i >= choice_start and (label := choice.fullmatch(text)):
                parts = [label[2] or ""]
                options.append((label[1].lower(), parts))
            else:
                parts.append(text)
        if len(options) < 2:
            continue
        options = tuple((label, " ".join(" ".join(parts).split())) for label, parts in options)
        if not answer and index + 1 < len(block):
            answer = block[index + 1][2]
        # Accept the printed wording only when it identifies exactly one option.
        # The caller also checks these wordings against the question paper.
        from_text = False
        if not re.fullmatch(rf"{ANSWER_LABEL}(?:\s*(?:,|and|&|\+)\s*{ANSWER_LABEL})*", answer, re.I):
            stated = re.fullmatch(r"(?:\(([a-l])\)|([a-l])[.):])\s+(.+)", answer, re.I)
            wording = stated[3] if stated else answer
            matches = [label for label, value in options if value and value == wording]
            if stated or matches:
                label = (stated[1] or stated[2]).lower() if stated else None
                answer = matches[0] if len(matches) == 1 and label in (None, matches[0]) else ""
                from_text = True
        page, box, _ = rows[start]
        explained = any(EXPLANATION_HEADING.match(text) for _, _, text in block[index + 1:])
        confirmations = {m[1].lower() for _, _, text in block[index + 1:]
                         if (m := re.fullmatch(r"Exp(?:lanation)?[):]\s*Option\s+\(?([a-l])\)?\s+is the correct answer[.!]?", text, re.I))}
        distinct_labels = len({label for label, _ in options}) == len(options)
        consistent = distinct_labels and (not confirmations or confirmations == {answer.strip("() ").lower()})
        answer_page, answer_box, _ = block[index]
        results[(page, box.y0, box.x0)] = Solution(int(heading[1]), page, box.y0,
            answer if len(markers) == 1 and consistent else "", explained=explained, explicit_label=True,
            crop_start=(answer_page, answer_box.y0), reprinted_prompt=" ".join(" ".join(prompt).split()),
            reprinted_options=options, answer_from_text=from_text)
    return results


def read_detailed_answers(doc, layouts, *, allow_key_only=False, section_types=()):
    """Return key lines before the first solution and unambiguous question regions."""
    if worked := worked_answer_sheet(doc, layouts):
        return worked
    reprinted = reprinted_solutions(layouts)
    beginnings = []
    inline_format = any(INLINE_TITLE.fullmatch(text) for _, text in layouts[0].lines)
    vision = inline_format and any("www.visionias.in" in text.lower() for _, text in layouts[0].lines)
    inline_margin = None
    explanation_margin = None
    separate_section = False
    section = ""
    for index, layout in enumerate(layouts):
        lines = sorted(layout.lines, key=lambda pair: (round(pair[0].y0, 1), pair[0].x0))
        if not lines:
            continue
        left = min(box.x0 for box, _ in lines)
        for position, (box, text) in enumerate(lines):
            if (section_heading := SECTION.fullmatch(text)) and text.split()[0].lower() in section_types:
                section = section_heading[1].casefold()
                continue
            if EXPLANATION_TITLE.fullmatch(text):
                separate_section = True
                continue
            nearby = [(region, value) for region, value in lines[position + 1:position + 6]
                      if region.y0 - box.y0 <= 80]
            if repeated := reprinted.get((index + 1, box.y0, box.x0)):
                repeated.section = section
                beginnings.append(repeated)
                continue
            heading = INLINE_HEADING.fullmatch(text)
            body = bool(nearby and nearby[0][0].y0 - box.y0 <= 35 and
                        not any(pattern.match(nearby[0][1]) for pattern in SOLUTION_BOUNDARIES) and
                        re.search(r"\b[A-Za-z]{2,}\s+[A-Za-z]{2,}\b", nearby[0][1]))
            labeled = LABELED_ENTRY.fullmatch(text)
            if labeled:
                beginnings.append(Solution(int(labeled[1]), index + 1, box.y0, labeled[2].lower(),
                                           explained=bool(labeled[3]), inline=True, explicit_label=True, section=section))
                continue
            if heading and (inline_format or (allow_key_only and body)):
                if inline_margin is None:
                    inline_margin = box.x0
                if abs(box.x0 - inline_margin) <= 5:
                    beginnings.append(Solution(int(heading[1]), index + 1, box.y0, heading[2].lower(), inline=True, section=section))
                continue
            if explicit := NUMBERED_EXPLANATION.match(text):
                beginnings.append(Solution(int(explicit[1] or explicit[2]), index + 1, box.y0, explained=True, key_from_summary=True, section=section))
                continue
            if (separate_section and (numbered := NUMBERED_ENTRY.fullmatch(text))
                    and not any(ANSWER_HEADING.fullmatch(value) for _, value in nearby[:2])):
                if explanation_margin is None:
                    explanation_margin = box.x0
                if abs(box.x0 - explanation_margin) <= 5:
                    beginnings.append(Solution(int(numbered[1]), index + 1, box.y0, explained=True, key_from_summary=True, section=section))
                    continue
            match = QUESTION_HEADING.fullmatch(text)
            scanned_match = OCR_QUESTION_HEADING.fullmatch(text) if layout.scanned and not match else None
            if not (match or scanned_match) or box.x0 > left + 20:
                continue
            answer = ""
            explained = False
            has_answer_heading = False
            for offset, (_, value) in enumerate(nearby):
                if any(pattern.match(value) for pattern in SOLUTION_BOUNDARIES):
                    break
                if marker := ANSWER_HEADING.fullmatch(value):
                    if has_answer_heading:
                        # Multiple answer lines can be corrections or competing keys.
                        answer = ""
                        break
                    has_answer_heading = True
                    answer = marker[1]
                    if not answer and offset + 1 < len(nearby):
                        next_line = nearby[offset + 1][1]
                        if not EXPLANATION_HEADING.match(next_line):
                            answer = next_line
                if EXPLANATION_HEADING.match(value):
                    explained = True
                    break
            if scanned_match and (not answer or not explained):
                continue
            digits = match[1] if match else scanned_match[1].translate(OCR_DIGITS)
            alternate = (int(digits[1:]) if scanned_match and len(digits) == 3
                         and scanned_match[1][0] in "IlS" else None)
            if layout.scanned:
                answer = re.sub(r"^\(?(?:¢c?|c¢)\)?$", "c", answer)
            key_from_summary = allow_key_only and not has_answer_heading and (explained or body)
            beginnings.append(Solution(int(digits), index + 1, box.y0, answer, explained or key_from_summary,
                                       alternate_number=alternate, key_from_summary=key_from_summary, section=section))

    if not beginnings:
        if allow_key_only:
            return layouts, {}
        raise DocumentError("The detailed PDF needs numbered solutions, such as Q1 followed by Answer and Explanation.")
    first = beginnings[0]
    key_layouts = []
    key_on_page = next(((index, box.y1) for index, layout in enumerate(layouts[:first.page])
                        for box, text in layout.lines if KEY_TITLE.search(text)
                        and (index + 1 < first.page or box.y1 < first.top)), None)
    for index, layout in enumerate(layouts):
        number = index + 1
        if number > first.page:
            break
        lines = [(box, text) for box, text in layout.lines if number < first.page or box.y1 < first.top]
        if key_on_page:
            header_page, header_bottom = key_on_page
            lines = [(box, text) for box, text in lines
                     if KEY_CONTEXT.match(text) or index > header_page or (index == header_page and box.y0 >= header_bottom)]
        if layout.scanned:
            lines = [(box, re.sub(r"^(\d{1,3})\s*,\s*(?=\()", r"\1.", text)) for box, text in lines]
        key_layouts.append(type(layout)(lines, [], layout.scanned))
    keyed_solutions = [solution for solution in beginnings if solution.answer and (solution.inline or allow_key_only)]
    if keyed_solutions and not any(
        re.match(r"^(?:Q(?:uestion)?\.?\s*)?\d{1,3}(?:[.):\s]|$)|^(?:Q(?:uestion)?s?(?:\s*Nos?)?)[.:\s|]+\d", text, re.I)
        for layout in key_layouts for _, text in layout.lines
    ):
        lines = []
        for solution in keyed_solutions:
            if solution.section:
                lines.append((pdf.Rect(), f"Section {solution.section}"))
            lines.append((pdf.Rect(), f"{solution.number}. {solution.answer}"))
        key_layouts = [type(layouts[0])(lines, [], any(layouts[s.page - 1].scanned for s in keyed_solutions))]
    solutions = defaultdict(list)
    cover = " ".join(text for _, text in layouts[0].lines)
    sample_profile = (
        ("ANSWER KEY AND EXPLANATION" in cover.upper() or
         (layouts[0].scanned and re.search(r"\bTEST\s*[-–].+\bPT\s*[-–]\s*\d+\b", cover, re.I)))
        and all(any(box.y0 > 736 and "vajiram & ravi" in text.lower() for box, text in layout.lines)
                for layout in layouts[1:3])
    )
    for index, current in enumerate(beginnings):
        next_solution = beginnings[index + 1] if index + 1 < len(beginnings) else None
        if current.alternate_number is not None and index > 0:
            # Some scanned headings have a duplicated glyph before a two-digit number.
            if current.alternate_number == beginnings[index - 1].number + 1 and (
                not next_solution or next_solution.number == current.alternate_number + 1
            ):
                current.number = current.alternate_number
        final_page = next_solution.page if next_solution else len(doc)
        first_page, first_top = current.crop_start or (current.page, current.top)
        for page_number in range(first_page, final_page + 1):
            page = doc[page_number - 1]
            if page.rotation and layouts[page_number - 1].scanned:
                current.incomplete = True
                continue
            bounds = page.rect * page.derotation_matrix
            # The verified layout has a repeating masthead and footer in these bands.
            top = 39 if sample_profile else 0
            bottom = min(736, bounds.height) if sample_profile else bounds.height
            if not sample_profile and not vision:
                top, bottom = booklet_body_bounds(layouts[page_number - 1], bounds.height)
            if vision:
                page_lines = layouts[page_number - 1].lines
                if page_number != current.page and any(box.y0 < 100 and VISION_COPYRIGHT.match(text) for box, text in page_lines):
                    break
                bottom = min((box.y0 - 2 for box, text in page_lines
                              if box.y0 > bounds.height * .9 and "www.visionias.in" in text.lower()), default=bottom)
            if page_number == first_page:
                top = max(0, first_top - (5 if layouts[page_number - 1].scanned else 2))
            if next_solution and page_number == next_solution.page:
                bottom = min(bottom, next_solution.top - 3)
            if bottom <= top:
                continue
            if current.inline:
                current.explained |= any(
                    top <= box.y0 < bottom and re.search(r"[A-Za-z]{2,}", text)
                    and (box.x0 > inline_margin + 30 if vision and inline_margin is not None else not (INLINE_HEADING.fullmatch(text) or LABELED_ENTRY.fullmatch(text)))
                    for box, text in layouts[page_number - 1].lines
                )
            if next_solution and page_number == next_solution.page and page_number != current.page:
                lines = layouts[page_number - 1].lines
                has_text = any(top <= box.y0 < bottom for box, _ in lines)
                region = pdf.Rect(0, top, bounds.width, bottom)
                has_image = any(region.intersects(pdf.Rect(image["bbox"])) for image in page.get_image_info()
                                if pdf.Rect(image["bbox"]).get_area() < page.rect.get_area() * .9)
                if not has_text and not has_image:
                    continue
            current.crops.append(dict(page=page_number, bounds=(0, top, bounds.width, bottom)))
        solutions[(current.section, current.number)].append(current)
    return key_layouts, solutions


def render_solution(doc, output, number, regions):
    crops = []
    for index, region in enumerate(regions, 1):
        page_number = region["page"]
        file = f"answer-{number}-{index}.png"
        rect = pdf.Rect(region["bounds"])
        if output:
            scale = min(2.3, 2000 / max(rect.width, rect.height))
            page = doc[page_number - 1]
            page.get_pixmap(matrix=pdf.Matrix(scale, scale), clip=rect * page.rotation_matrix, alpha=False).save(output / file)
        crops.append(dict(page=page_number, file=file))
    return crops

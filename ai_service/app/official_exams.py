import csv
import io
import json
import math
import os
import re
import subprocess
import zipfile
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation
from uuid import UUID

import pypdfium2
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from ai_service.app.rag import DocumentPage, extract_document

MAX_PAPER_BYTES = 10 * 1024 * 1024
MAX_PAPER_CHARACTERS = 500_000
MAX_PAPER_PAGES = 100
MAX_OCR_PAGES = 12
MAX_WORKBOOK_BYTES = 256 * 1024
MAX_WORKBOOK_ROWS = 101
MAX_WORKBOOK_COLUMNS = 128
MAX_WORKBOOK_CELL_LENGTH = 4096


def extract_official_question_paper(data: bytes, file_type: str) -> dict:
    if not isinstance(data, bytes) or not data or len(data) > MAX_PAPER_BYTES:
        raise ValueError("Question papers must be between 1 byte and 10 MB.")
    if file_type not in {"pdf", "docx", "text"}:
        raise ValueError("Only PDF, DOCX, and TXT question papers are supported.")

    try:
        pages = extract_document(
            data, file_type, MAX_PAPER_CHARACTERS, max_pages=MAX_PAPER_PAGES,
        )
    except ValueError as error:
        if file_type != "pdf" or str(error) != "No readable text was found in the document.":
            raise
        pages = []

    ocr_pages = []
    page_count = 1
    if file_type == "pdf":
        pages, ocr_pages, page_count = _ocr_missing_pdf_pages(data, pages)
    text = "\n".join(page.content for page in pages)
    if len(text) > MAX_PAPER_CHARACTERS:
        raise ValueError("Extracted question paper text exceeds the processing limit.")
    questions = parse_numbered_questions(pages)
    return {
        "questions": questions,
        "pageCount": page_count,
        "ocrPages": ocr_pages,
        "extractedCharacterCount": len(text),
    }


def _ocr_missing_pdf_pages(data: bytes, text_pages: list[DocumentPage]) -> tuple[list[DocumentPage], list[int], int]:
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data), strict=True)
        if reader.is_encrypted:
            raise ValueError("Encrypted PDF files are not supported.")
        page_count = len(reader.pages)
        if page_count > MAX_PAPER_PAGES:
            raise ValueError(f"The PDF exceeds the maximum of {MAX_PAPER_PAGES} pages.")
        readable = {page.page_number: page.content for page in text_pages if page.page_number}
        missing = [number for number in range(1, page_count + 1) if number not in readable]
        if not missing:
            return text_pages, [], page_count
        if len(missing) > MAX_OCR_PAGES:
            raise ValueError(f"Local OCR is limited to {MAX_OCR_PAGES} scanned pages per question paper.")

        pdf = pypdfium2.PdfDocument(data)
        total_characters = sum(len(content) for content in readable.values())
        ocr_pages = []
        for number in missing:
            page = pdf[number - 1]
            width, height = page.get_size()
            scale = min(1.5, 2400 / max(width, height))
            if width * scale * height * scale > 12_000_000:
                raise ValueError("A scanned PDF page exceeds the local OCR image-size limit.")
            image = page.render(scale=scale).to_pil()
            image_buffer = io.BytesIO()
            image.save(image_buffer, format="PNG")
            try:
                result = subprocess.run(
                    ["tesseract", "stdin", "stdout", "--psm", "6"],
                    input=image_buffer.getvalue(),
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=8,
                    check=False,
                    env={
                        **{
                            key: os.environ[key]
                            for key in ("PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP")
                            if key in os.environ
                        },
                        "OMP_THREAD_LIMIT": "1",
                    },
                )
            except FileNotFoundError as error:
                raise ValueError("Scanned PDF detected, but the local Tesseract OCR engine is unavailable.") from error
            except subprocess.TimeoutExpired as error:
                raise ValueError(f"Local OCR timed out on page {number}; reduce the scanned page count and retry.") from error
            if result.returncode != 0:
                raise ValueError(f"Local OCR could not read scanned page {number}.")
            content = result.stdout.decode("utf-8", errors="replace").strip()
            if content:
                readable[number] = content
                ocr_pages.append(number)
                total_characters += len(content)
                if total_characters > MAX_PAPER_CHARACTERS:
                    raise ValueError("OCR text exceeds the question paper processing limit.")
        return [DocumentPage(number, readable[number]) for number in sorted(readable)], ocr_pages, page_count
    except ValueError:
        raise
    except (OSError, TypeError) as error:
        raise ValueError("The PDF could not be rendered for local OCR.") from error


def parse_numbered_questions(pages: list[DocumentPage]) -> list[dict]:
    pattern = re.compile(r"^[ \t]*(?:Q(?:uestion)?[ \t]*)?(\d{1,3})[.)\-:][ \t]+", re.IGNORECASE | re.MULTILINE)
    text_parts = []
    offsets = []
    cursor = 0
    for page in pages:
        offsets.append((cursor, page.page_number))
        text_parts.append(page.content)
        cursor += len(page.content) + 1
    text = "\n".join(text_parts)
    headings = list(pattern.finditer(text))
    if not headings or len(headings) > 100:
        raise ValueError("No numbered questions were found. Use headings such as “1. Explain routing.”")
    numbers = [int(heading.group(1)) for heading in headings]
    if any(number < 1 or number > 100 for number in numbers) or len(set(numbers)) != len(numbers):
        raise ValueError("Question numbers must be unique integers from 1 to 100.")
    questions = []
    for index, heading in enumerate(headings):
        end = headings[index + 1].start() if index + 1 < len(headings) else len(text)
        question_text = text[heading.end():end].strip()
        if not question_text or len(question_text) > 5000:
            raise ValueError(f"Extracted question {numbers[index]} must contain between 1 and 5,000 characters.")
        page_number = next(
            (number for start, number in reversed(offsets) if heading.start() >= start),
            None,
        )
        questions.append({
            "questionNumber": numbers[index],
            "questionText": question_text,
            "pageNumber": page_number,
        })
    return questions


def validate_mapping_suggestions(
    response_text: str,
    questions: list[dict],
    course_units: list[dict],
    topics: list[dict],
    course_outcomes: list[dict],
) -> list[dict]:
    text = response_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE)
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as error:
        raise ValueError("The mapping agent returned invalid JSON.") from error
    mappings = payload.get("mappings") if isinstance(payload, dict) else None
    if not isinstance(mappings, list) or len(mappings) != len(questions):
        raise ValueError("The mapping agent must return exactly one suggestion per question.")

    question_numbers = {question["questionNumber"] for question in questions}
    unit_by_id = {str(item["id"]): item for item in course_units}
    topic_by_id = {str(item["id"]): item for item in topics}
    outcome_by_id = {str(item["id"]): item for item in course_outcomes}
    validated = []
    seen = set()
    for mapping in mappings:
        if not isinstance(mapping, dict) or set(mapping) != {
            "question_number", "unit_id", "topic_id", "outcome_id", "rationale",
        }:
            raise ValueError("The mapping agent returned an invalid suggestion shape.")
        number = mapping["question_number"]
        if type(number) is not int or number not in question_numbers or number in seen:
            raise ValueError("The mapping agent returned a missing or duplicate question number.")
        unit_id = _normalize_authorized_uuid(mapping["unit_id"], unit_by_id)
        topic_id = mapping["topic_id"]
        outcome_id = _normalize_authorized_uuid(mapping["outcome_id"], outcome_by_id)
        if unit_id is not None and (not isinstance(unit_id, str) or unit_id not in unit_by_id):
            raise ValueError("The mapping agent suggested a unit outside the authorized course curriculum.")
        if topic_id is not None and (not isinstance(topic_id, str) or topic_id not in topic_by_id):
            raise ValueError("The mapping agent suggested a topic outside the authorized course curriculum.")
        if outcome_id is not None and (not isinstance(outcome_id, str) or outcome_id not in outcome_by_id):
            raise ValueError("The mapping agent suggested an outcome outside the authorized course curriculum.")
        topic = topic_by_id.get(topic_id) if topic_id is not None else None
        topic_unit = topic.get("unitId") if topic else None
        if topic_unit and unit_id and topic_unit != unit_id:
            raise ValueError("The mapping agent paired a topic with a different syllabus unit.")
        rationale = mapping["rationale"]
        if not isinstance(rationale, str) or not rationale.strip() or len(rationale) > 500:
            raise ValueError("The mapping agent returned an invalid rationale.")
        seen.add(number)
        validated.append({
            "questionNumber": number,
            "unitId": unit_id,
            "unitTitle": unit_by_id[unit_id].get("title") if unit_id else None,
            "topicId": topic_id,
            "topicTitle": topic.get("title") if topic else None,
            "outcomeId": outcome_id,
            "outcomeCode": outcome_by_id[outcome_id].get("code") if outcome_id else None,
            "rationale": rationale.strip(),
        })
    return sorted(validated, key=lambda item: item["questionNumber"])


def _normalize_authorized_uuid(value, authorized_ids):
    if not isinstance(value, str) or value in authorized_ids:
        return value
    compact = "".join(value.split())
    if compact not in authorized_ids:
        return value
    try:
        UUID(compact)
    except ValueError:
        return value
    return compact


def workbook_to_csv(data: bytes) -> dict:
    if not isinstance(data, bytes) or not data or len(data) > MAX_WORKBOOK_BYTES:
        raise ValueError("Marks workbooks must be between 1 byte and 256 KB.")
    if not zipfile.is_zipfile(io.BytesIO(data)):
        raise ValueError("The uploaded workbook is not a valid XLSX file.")
    try:
        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=False)
    except (InvalidFileException, OSError, ValueError, zipfile.BadZipFile) as error:
        raise ValueError("The uploaded workbook could not be read as XLSX.") from error
    try:
        visible_sheets = [sheet for sheet in workbook.worksheets if sheet.sheet_state == "visible"]
        if len(visible_sheets) != 1 or len(workbook.worksheets) != 1:
            raise ValueError("Use one visible worksheet per marks workbook.")
        sheet = visible_sheets[0]
        rows = []
        for row_number, cells in enumerate(
            sheet.iter_rows(min_row=1, max_row=MAX_WORKBOOK_ROWS + 1, max_col=MAX_WORKBOOK_COLUMNS + 1),
            start=1,
        ):
            if row_number > MAX_WORKBOOK_ROWS and any(cell.value is not None for cell in cells):
                raise ValueError("The marks workbook contains more than 100 student rows.")
            if row_number > MAX_WORKBOOK_ROWS:
                break
            if len(cells) > MAX_WORKBOOK_COLUMNS and any(cell.value is not None for cell in cells[MAX_WORKBOOK_COLUMNS:]):
                raise ValueError("The marks workbook contains more than 128 columns.")
            values = []
            for cell in cells[:MAX_WORKBOOK_COLUMNS]:
                value = cell.value
                if cell.data_type == "f":
                    raise ValueError(f"Formula cells are not supported (row {row_number}, column {cell.column}).")
                if value is None:
                    values.append("")
                elif isinstance(value, bool) or isinstance(value, (date, datetime, time)):
                    raise ValueError(f"Unsupported cell type at row {row_number}, column {cell.column}.")
                elif isinstance(value, (int, float, Decimal)):
                    try:
                        decimal = Decimal(str(value))
                    except InvalidOperation as error:
                        raise ValueError(f"Invalid numeric cell at row {row_number}, column {cell.column}.") from error
                    if not decimal.is_finite() or not math.isfinite(float(decimal)):
                        raise ValueError(f"Invalid numeric cell at row {row_number}, column {cell.column}.")
                    values.append(format(decimal, "f"))
                elif isinstance(value, str):
                    if len(value) > MAX_WORKBOOK_CELL_LENGTH:
                        raise ValueError(f"A workbook cell exceeds {MAX_WORKBOOK_CELL_LENGTH} characters.")
                    values.append(value)
                else:
                    raise ValueError(f"Unsupported cell type at row {row_number}, column {cell.column}.")
            while values and values[-1] == "":
                values.pop()
            if any(value.strip() for value in values):
                rows.append(values)
        if len(rows) < 2:
            raise ValueError("The marks workbook must include a header and student rows.")
        buffer = io.StringIO(newline="")
        writer = csv.writer(buffer, lineterminator="\n")
        writer.writerows(rows)
        return {"csv": buffer.getvalue(), "sheetName": sheet.title, "rowCount": len(rows) - 1}
    finally:
        workbook.close()

import io
import json
from types import SimpleNamespace
from uuid import uuid4

import pytest
from openpyxl import Workbook
from pypdf import PdfWriter

from ai_service.app.official_exams import (
    extract_official_question_paper,
    parse_numbered_questions,
    validate_mapping_suggestions,
    workbook_to_csv,
)
from ai_service.app.rag import DocumentPage


def test_text_question_paper_extraction_returns_only_numbered_questions():
    result = extract_official_question_paper(
        b"1. Explain a graph.\nInclude a diagram.\n\n2) Compare BFS and DFS.",
        "text",
    )

    assert [question["questionNumber"] for question in result["questions"]] == [1, 2]
    assert result["questions"][0]["questionText"] == "Explain a graph.\nInclude a diagram."
    assert result["ocrPages"] == []


def test_question_extraction_does_not_invent_or_accept_duplicate_questions():
    with pytest.raises(ValueError, match="No numbered questions"):
        parse_numbered_questions([DocumentPage(1, "Discuss the syllabus.")])
    with pytest.raises(ValueError, match="unique integers"):
        parse_numbered_questions([DocumentPage(1, "1. First\n1. Duplicate")])


def test_mapping_validation_rejects_ids_outside_the_authorized_course():
    questions = [{"questionNumber": 1, "questionText": "Explain routing."}]
    mappings = {
        "mappings": [{
            "question_number": 1,
            "unit_id": "untrusted-unit",
            "topic_id": None,
            "outcome_id": None,
            "rationale": "Unverified mapping.",
        }],
    }
    with pytest.raises(ValueError, match="outside the authorized"):
        validate_mapping_suggestions(
            json.dumps(mappings),
            questions,
            [{"id": "unit-1", "title": "Networking"}],
            [],
            [],
        )


def test_mapping_validation_repairs_whitespace_only_inside_authorized_uuids():
    unit_id = str(uuid4())
    outcome_id = str(uuid4())
    mappings = {
        "mappings": [{
            "question_number": 1,
            "unit_id": unit_id[:2] + " " + unit_id[2:],
            "topic_id": None,
            "outcome_id": outcome_id[:4] + "\n" + outcome_id[4:],
            "rationale": "The suggested mapping matches the authorized curriculum.",
        }],
    }

    result = validate_mapping_suggestions(
        json.dumps(mappings),
        [{"questionNumber": 1, "questionText": "Explain routing."}],
        [{"id": unit_id, "title": "Networking"}],
        [],
        [{"id": outcome_id, "code": "CO1"}],
    )

    assert result[0]["unitId"] == unit_id
    assert result[0]["outcomeId"] == outcome_id


def test_scanned_pdf_uses_bounded_local_tesseract_fallback(monkeypatch):
    writer = PdfWriter()
    writer.add_blank_page(width=360, height=360)
    stream = io.BytesIO()
    writer.write(stream)

    def fake_tesseract(*_args, **kwargs):
        assert kwargs["timeout"] == 8
        assert kwargs["env"]["OMP_THREAD_LIMIT"] == "1"
        assert "PATH" in kwargs["env"]
        return SimpleNamespace(returncode=0, stdout=b"1. Explain a binary tree.", stderr=b"")

    monkeypatch.setattr("ai_service.app.official_exams.subprocess.run", fake_tesseract)
    result = extract_official_question_paper(stream.getvalue(), "pdf")

    assert result["ocrPages"] == [1]
    assert result["questions"][0]["questionText"] == "Explain a binary tree."


def test_scanned_pdf_reports_missing_local_ocr_engine(monkeypatch):
    writer = PdfWriter()
    writer.add_blank_page(width=72, height=72)
    stream = io.BytesIO()
    writer.write(stream)
    monkeypatch.setattr(
        "ai_service.app.official_exams.subprocess.run",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(FileNotFoundError()),
    )

    with pytest.raises(ValueError, match="Tesseract OCR engine is unavailable"):
        extract_official_question_paper(stream.getvalue(), "pdf")


def test_xlsx_conversion_preserves_marks_rows_for_existing_csv_validation():
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Marks"
    sheet.append(["roll_number", "total_marks", "Q1"])
    sheet.append(["C24-IOT-001", 8.5, 4])
    sheet.append(["C24-IOT-002", 9, 5])
    stream = io.BytesIO()
    workbook.save(stream)

    result = workbook_to_csv(stream.getvalue())

    assert result == {
        "csv": "roll_number,total_marks,Q1\nC24-IOT-001,8.5,4\nC24-IOT-002,9,5\n",
        "sheetName": "Marks",
        "rowCount": 2,
    }


def test_xlsx_conversion_rejects_formulas_and_ambiguous_sheets():
    workbook = Workbook()
    workbook.active.append(["roll_number", "marks"])
    workbook.active.append(["C24-IOT-001", "=4+4"])
    stream = io.BytesIO()
    workbook.save(stream)
    with pytest.raises(ValueError, match="Formula cells"):
        workbook_to_csv(stream.getvalue())

    workbook.create_sheet("Other")
    stream = io.BytesIO()
    workbook.save(stream)
    with pytest.raises(ValueError, match="one visible worksheet"):
        workbook_to_csv(stream.getvalue())


def test_workbook_size_and_binary_validation():
    with pytest.raises(ValueError, match="valid XLSX"):
        workbook_to_csv(b"not an xlsx")
    with pytest.raises(ValueError, match="256 KB"):
        workbook_to_csv(b"x" * (256 * 1024 + 1))
def test_pdf_text_and_docx_read_the_same_numbered_question():
    import io
    from docx import Document
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
    from ai_service.app.official_exams import extract_official_question_paper

    doc = Document()
    doc.add_paragraph("1. Explain routing.")
    docx = io.BytesIO()
    doc.save(docx)

    writer = PdfWriter()
    page = writer.add_blank_page(width=400, height=400)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
    })
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 14 Tf 40 350 Td (1. Explain routing.) Tj ET")
    page[NameObject("/Contents")] = writer._add_object(stream)
    pdf = io.BytesIO()
    writer.write(pdf)

    for file, kind in ((pdf, "pdf"), (docx, "docx")):
        result = extract_official_question_paper(file.getvalue(), kind)
        assert result["questions"][0]["questionText"] == "Explain routing."
        assert result["ocrPages"] == []

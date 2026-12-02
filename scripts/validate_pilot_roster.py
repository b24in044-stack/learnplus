"""Validate the official pilot rosters offline without accepting passwords."""

import argparse
import csv
from pathlib import Path
import re


STUDENT_COLUMNS = ("email", "full_name", "roll_number", "department_code", "academic_year", "semester", "section")
FACULTY_COLUMNS = ("email", "full_name", "employee_id", "department_code", "subject_codes")
EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


def validate(
    path: Path,
    columns: tuple[str, ...],
    emails: set[str],
    optional_fields: frozenset[str] = frozenset(),
) -> tuple[int, set[tuple[str, ...]]]:
    identifiers: set[str] = set()
    sections: set[tuple[str, ...]] = set()
    record_count = 0
    with path.open(encoding="utf-8-sig", newline="") as source:
        rows = csv.DictReader(source, strict=True)
        if rows.fieldnames != list(columns):
            raise ValueError(f"{path.name}: expected columns {', '.join(columns)}")
        for number, row in enumerate(rows, start=2):
            record_count += 1
            if None in row or any(
                not value.strip() and name not in optional_fields
                for name, value in row.items()
            ):
                raise ValueError(f"{path.name} row {number}: missing or extra fields")
            email = row["email"].strip().casefold()
            identifier = row[columns[2]].strip().casefold()
            if columns == FACULTY_COLUMNS and identifier:
                raise ValueError(
                    f"{path.name} row {number}: leave employee_id blank until an administrator verifies it"
                )
            if not EMAIL.fullmatch(email):
                raise ValueError(f"{path.name} row {number}: invalid email")
            if email in emails:
                raise ValueError(f"{path.name} row {number}: duplicate email across the rosters")
            if identifier and identifier in identifiers:
                raise ValueError(f"{path.name} row {number}: duplicate institutional identifier")
            emails.add(email)
            if identifier:
                identifiers.add(identifier)
            if "section" in row:
                sections.add(tuple(row[name].strip().casefold() for name in STUDENT_COLUMNS[3:]))
    return record_count, sections


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("students", type=Path)
    parser.add_argument("faculty", type=Path)
    args = parser.parse_args()
    try:
        emails: set[str] = set()
        students, sections = validate(args.students, STUDENT_COLUMNS, emails)
        faculty, _ = validate(
            args.faculty,
            FACULTY_COLUMNS,
            emails,
            optional_fields=frozenset({"employee_id"}),
        )
        if len(sections) != 1 or not students or not faculty:
            raise ValueError("Supply non-empty official rosters for exactly one student section.")
    except (OSError, UnicodeError, ValueError, csv.Error) as error:
        parser.exit(1, f"{error}\n")
    print(f"Roster validated: {students} students, {faculty} faculty, one section.")


if __name__ == "__main__":
    main()

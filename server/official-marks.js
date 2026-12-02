const MAX_CSV_LENGTH = 1024 * 1024;
const MAX_CSV_ROWS = 100;
const MAX_CSV_COLUMNS = 128;
const MAX_CSV_FIELD_LENGTH = 4096;

const fail = (message) => Object.assign(new Error(message), { status: 400 });

function parseCsvRows(text) {
  if (typeof text !== 'string' || !text.trim()) throw fail('Upload a non-empty CSV file.');
  if (text.length > MAX_CSV_LENGTH) throw Object.assign(fail('The marks CSV must be at most 1 MB.'), { status: 413 });

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;
  const pushField = () => {
    if (field.length > MAX_CSV_FIELD_LENGTH) throw fail('A CSV field exceeds the supported length.');
    row.push(field);
    field = '';
    closedQuote = false;
    if (row.length > MAX_CSV_COLUMNS) throw fail('The CSV contains too many columns.');
  };
  const pushRow = () => {
    pushField();
    if (row.some((cell) => cell.trim())) rows.push(row);
    row = [];
    if (rows.length > MAX_CSV_ROWS + 1) throw fail('The CSV contains more than 100 student rows.');
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (closedQuote && character !== ',' && character !== '\r' && character !== '\n') {
      throw fail('Unexpected characters after a quoted CSV field.');
    }
    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ',') {
      pushField();
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      pushRow();
    } else {
      field += character;
    }
  }
  if (quoted) throw fail('The CSV contains an unterminated quoted field.');
  if (field.length || row.length) pushRow();
  if (rows.length < 2) throw fail('The CSV must include a header and at least one student row.');
  return rows;
}

function normalizeHeader(value) {
  return value.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function parseMark(value, label) {
  const normalized = value.trim();
  if (!normalized || !/^(?:\d+|\d*\.\d{1,2})$/.test(normalized)) {
    throw fail(`${label} must be a non-negative number with at most two decimal places.`);
  }
  const number = Number(normalized);
  if (!Number.isFinite(number)) throw fail(`${label} is invalid.`);
  return number;
}

export function normalizeOfficialMarksCsv(text, questions, maximumMarks) {
  const [headerRow, ...dataRows] = parseCsvRows(text);
  const headers = headerRow.map(normalizeHeader);
  if (headers.some((header) => !header)) throw fail('CSV headers cannot be empty.');
  if (new Set(headers).size !== headers.length) throw fail('CSV headers must be unique.');

  const rollIndex = headers.findIndex((header) => ['roll_number', 'roll_no', 'rollnumber', 'student_id'].includes(header));
  if (rollIndex < 0) throw fail('The CSV must include a roll_number column.');
  const totalIndex = headers.findIndex((header) => ['total_marks', 'marks', 'total'].includes(header));
  const questionColumns = headers.flatMap((header, index) => {
    const match = header.match(/^(?:q|question)_?(\d+)$/);
    return match ? [{ questionNumber: Number(match[1]), index }] : [];
  });
  const knownHeaders = new Set([rollIndex, ...(totalIndex < 0 ? [] : [totalIndex]), ...questionColumns.map(({ index }) => index)]);
  if (knownHeaders.size !== headers.length) {
    throw fail('Use roll_number, total_marks, and optional Q1, Q2, ... columns only.');
  }
  if (totalIndex < 0 && questionColumns.length === 0) {
    throw fail('Include total_marks or question-wise Q1, Q2, ... columns.');
  }
  if (questionColumns.length) {
    const expected = [...questions].sort((a, b) => a.questionNumber - b.questionNumber);
    const supplied = [...questionColumns].sort((a, b) => a.questionNumber - b.questionNumber);
    if (supplied.length !== expected.length
      || supplied.some((column, index) => column.questionNumber !== expected[index]?.questionNumber)) {
      throw fail('Question-wise CSV columns must match every configured question number.');
    }
    if (expected.some((question) => question.mappingConfirmed !== true || !question.courseUnitId)) {
      throw fail('Confirm every question topic mapping before importing question-wise marks.');
    }
  }

  const rollNumbers = new Set();
  return dataRows.map((row, rowIndex) => {
    if (row.length !== headers.length) throw fail(`CSV row ${rowIndex + 2} has an unexpected number of columns.`);
    const rollNumber = row[rollIndex].trim().toUpperCase();
    if (!rollNumber || rollNumber.length > 100) throw fail(`CSV row ${rowIndex + 2} has an invalid roll number.`);
    if (rollNumbers.has(rollNumber)) throw fail(`Roll number ${rollNumber} appears more than once.`);
    rollNumbers.add(rollNumber);

    const questionMarks = questionColumns.map(({ questionNumber, index }) => {
      const question = questions.find((item) => item.questionNumber === questionNumber);
      if (!question) throw fail(`Question ${questionNumber} is not configured for this examination.`);
      const marks = parseMark(row[index], `Question ${questionNumber} marks on row ${rowIndex + 2}`);
      if (marks > Number(question.maximumMarks)) {
        throw fail(`Question ${questionNumber} marks exceed its maximum on row ${rowIndex + 2}.`);
      }
      return { questionId: question.id, marks };
    });
    const calculatedTotal = questionMarks.length
      ? questionMarks.reduce((sum, item) => sum + item.marks, 0)
      : null;
    const marks = totalIndex < 0
      ? calculatedTotal
      : parseMark(row[totalIndex], `Total marks on row ${rowIndex + 2}`);
    if (marks > maximumMarks) throw fail(`Total marks exceed the examination maximum on row ${rowIndex + 2}.`);
    if (calculatedTotal !== null && Math.abs(calculatedTotal - marks) > 0.01) {
      throw fail(`Total marks do not equal the question-wise sum on row ${rowIndex + 2}.`);
    }
    return { rollNumber, marks, questionMarks };
  });
}

export function normalizeOfficialExamQuestions(value, maximumMarks) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    throw fail('An examination must contain between 1 and 100 questions.');
  }
  const questions = value.map((question) => {
    const questionNumber = Number(question?.questionNumber);
    const maximumQuestionMarks = Number(question?.maximumMarks);
    const questionText = typeof question?.questionText === 'string' ? question.questionText.trim() : '';
    const courseUnitId = question?.courseUnitId || null;
    const courseOutcomeId = question?.courseOutcomeId || null;
    const topicId = question?.topicId || null;
    const topicTitle = typeof question?.topicTitle === 'string' ? question.topicTitle.trim() : null;
    const mappingConfirmed = question?.mappingConfirmed === true;
    if (!Number.isInteger(questionNumber) || questionNumber < 1 || questionNumber > 100) {
      throw fail('Question numbers must be integers from 1 to 100.');
    }
    if (!questionText || questionText.length > 5000) throw fail(`Question ${questionNumber} needs question text of at most 5000 characters.`);
    if (!Number.isFinite(maximumQuestionMarks) || maximumQuestionMarks <= 0
      || Math.round(maximumQuestionMarks * 100) !== maximumQuestionMarks * 100
      || maximumQuestionMarks > maximumMarks) {
      throw fail(`Question ${questionNumber} has an invalid maximum mark.`);
    }
    if (mappingConfirmed && !courseUnitId) {
      throw fail(`Question ${questionNumber} must have a syllabus unit before its mapping can be confirmed.`);
    }
    if ((topicId === null) !== (topicTitle === null)
      || (topicId !== null && (typeof topicId !== 'string' || !topicId.trim() || topicId.length > 200
        || !topicTitle || topicTitle.length > 200))) {
      throw fail(`Question ${questionNumber} has an invalid syllabus topic mapping.`);
    }
    return {
      questionNumber,
      questionText,
      maximumMarks: maximumQuestionMarks,
      courseUnitId,
      courseOutcomeId,
      topicId,
      topicTitle,
      mappingConfirmed,
    };
  });
  const questionNumbers = questions.map((question) => question.questionNumber);
  if (new Set(questionNumbers).size !== questionNumbers.length) throw fail('Question numbers must be unique.');
  const questionMaximum = questions.reduce((total, question) => total + question.maximumMarks, 0);
  if (questionMaximum > maximumMarks) throw fail('Question maximum marks cannot exceed the examination maximum.');
  return questions;
}

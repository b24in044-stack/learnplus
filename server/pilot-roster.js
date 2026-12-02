const formats = {
  student: ['email', 'full_name', 'roll_number', 'department_code', 'academic_year', 'semester', 'section'],
  faculty: ['email', 'full_name', 'employee_id', 'department_code', 'subject_codes'],
};

function readCsv(source) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') { field += '"'; index++; }
      else if (character === '"') { quoted = false; closed = true; }
      else field += character;
    } else if (character === ',' || character === '\n' || character === '\r') {
      row.push(field.trim());
      field = '';
      closed = false;
      if (character === ',') continue;
      rows.push(row);
      row = [];
      if (character === '\r' && source[index + 1] === '\n') index++;
    } else if (character === '"' && !field && !closed) {
      quoted = true;
    } else if (character === '"' || (closed && !/\s/.test(character))) {
      throw new Error(`CSV record ${rows.length + 1} has invalid quotation.`);
    } else if (!closed) field += character;
  }
  if (quoted) throw new Error(`CSV record ${rows.length + 1} has an unclosed quote.`);
  if (row.length || field || closed) rows.push([...row, field.trim()]);
  return rows;
}

const normalized = (value) => String(value ?? '').trim().toLowerCase();

export function previewPilotRoster(role, source, scope, courses, existing = []) {
  const columns = Object.hasOwn(formats, role) ? formats[role] : null;
  if (!columns || typeof source !== 'string' || source.length > 65_536) {
    throw new Error('Choose a roster type and provide a CSV of no more than 64 Ki characters.');
  }
  const [header, ...records] = readCsv(source.replace(/^\uFEFF/, ''));
  if (header?.join(',') !== columns.join(',')) throw new Error(`Expected columns ${columns.join(', ')}.`);
  if (records.length < 1 || records.length > 100) throw new Error('Supply between 1 and 100 roster records.');
  const emails = new Set(existing.map((row) => normalized(row.email)));
  const identifiers = new Set(existing.filter((row) => row.account_role === role)
    .map((row) => normalized(row.institutional_id)));
  const available = new Map();
  for (const course of courses) {
    const code = normalized(course.code);
    available.set(code, available.has(code) ? null : course.id);
  }
  const allocated = new Set(existing.flatMap((row) => row.course_ids || []));
  return records.map((record, index) => {
    const [email, name, identifier, department, yearOrSubjects, semester, section] = record;
    const issues = [];
    const address = normalized(email);
    const key = normalized(identifier);
    const hasMissingField = record.some((value, fieldIndex) =>
      !value && !(role === 'faculty' && fieldIndex === 2));
    if (record.length !== columns.length || hasMissingField) issues.push('Missing or extra field.');
    if (address.length > 254 || !/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(address)) issues.push('Invalid email.');
    if (!name || name.length > 120 || (role === 'student' && (!key || key.length > 64))) {
      issues.push('Invalid name or institutional identifier.');
    }
    if (role === 'faculty' && key) issues.push('Leave employee ID blank; add it after administrator verification.');
    if (emails.has(address)) issues.push('Email already appears in the roster.');
    if (key && identifiers.has(key)) issues.push('Institutional identifier already appears for this role.');
    if (normalized(department) !== normalized(scope.departmentCode)) issues.push('Department does not match this class.');
    const ids = [];
    if (role === 'student') {
      if ([yearOrSubjects, semester, section].some((value, position) =>
        normalized(value) !== normalized([scope.academic_year, scope.semester, scope.section][position]))) {
        issues.push('Academic year, semester or section does not match this class.');
      }
    } else {
      const codes = String(yearOrSubjects ?? '').split('|').map(normalized);
      if (codes.length > 6 || new Set(codes).size !== codes.length) issues.push('Invalid or repeated subject code.');
      for (const code of codes) {
        const id = available.get(code);
        if (!id) issues.push(`Unknown or ambiguous subject code ${code || '(empty)'}.`);
        else if (allocated.has(id)) issues.push(`Subject ${code} already has a staged faculty allocation.`);
        else ids.push(id);
      }
    }
    emails.add(address);
    if (key) identifiers.add(key);
    ids.forEach((id) => allocated.add(id));
    return { record: index + 2, email: address, full_name: name,
      institutional_id: role === 'student' ? identifier : null,
      account_role: role, course_ids: ids, issues };
  });
}

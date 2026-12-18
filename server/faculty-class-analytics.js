async function rows(query) {
  const result = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query().order('id').range(offset, offset + 499);
    if (error) throw error;
    result.push(...data);
    if (data.length < 500) return result;
  }
}

export async function loadFacultyClassAnalytics(client, user, courseId) {
  const { data: course, error } = await client.from('courses')
    .select('id,institution_id,instructor_id,semester_id,metadata').eq('id', courseId).maybeSingle();
  if (error) throw error;
  if (!course || !(user.role === 'admin'
    ? course.institution_id && course.institution_id === user.institutionId
    : user.role === 'instructor' && course.instructor_id === user.id)) {
    throw Object.assign(new Error('Course not found or unavailable to this account.'), { status: 404 });
  }

  const [roster, exams, assignments, units, outcomes, institutions, semesters] = await Promise.all([
    rows(() => client.from('enrollments').select('id,student_id,enrolled_at,semester_id,metadata,profiles!enrollments_student_id_fkey(full_name,roll_number,is_active)')
      .eq('course_id', courseId).in('status', ['active', 'enrolled'])),
    rows(() => client.from('official_examinations').select('id,title,examination_type,maximum_marks,published_at')
      .eq('course_id', courseId).eq('status', 'published')),
    rows(() => client.from('assignments').select('id,title,max_points,due_at,created_at')
      .eq('course_id', courseId).in('status', ['published', 'closed'])),
    rows(() => client.from('course_units').select('id,title').eq('course_id', courseId)),
    rows(() => client.from('course_outcomes').select('id,code').eq('course_id', courseId)),
    course.institution_id ? rows(() => client.from('institutions').select('id,metadata').eq('id', course.institution_id)) : [],
    course.semester_id ? rows(() => client.from('semesters').select('id,name').eq('id', course.semester_id)) : [],
  ]);
  const rosterById = new Map();
  for (const record of roster) {
    if (!record.profiles?.is_active) continue;
    const previous = rosterById.get(record.student_id);
    if (previous && previous.enrolledAt <= record.enrolled_at) continue;
    rosterById.set(record.student_id, {
      id: record.student_id, name: record.profiles.full_name, roll: record.profiles.roll_number,
      enrolledAt: record.enrolled_at, section: record.metadata?.section || course.metadata?.section || null,
    });
  }
  const [examData, assignmentData] = await Promise.all([
    Promise.all(exams.map(async (exam) => {
      const [marks, questions] = await Promise.all([
        rows(() => client.from('official_exam_marks').select('id,student_id,marks,question_marks').eq('examination_id', exam.id)),
        rows(() => client.from('official_exam_questions').select('id,maximum_marks,course_unit_id,course_outcome_id,topic_title')
          .eq('examination_id', exam.id).eq('mapping_confirmed', true)),
      ]);
      return { ...exam, marks: marks.filter((mark) => rosterById.has(mark.student_id)), questions };
    })),
    Promise.all(assignments.map(async (assignment) => ({
      ...assignment,
      submissions: (await rows(() => client.from('assignment_submissions').select('id,student_id,submitted_at,status,grade,graded_at')
        .eq('assignment_id', assignment.id).neq('status', 'draft')))
        .filter((submission) => rosterById.has(submission.student_id)),
    }))),
  ]);
  const threshold = institutions[0]?.metadata?.official_exam_pass_percentage;
  return {
    students: [...rosterById.values()], exams: examData, assignments: assignmentData, units, outcomes,
    semester: semesters[0]?.name ?? null,
    demo: course.metadata?.synthetic === true,
    passPercentage: typeof threshold === 'number' && threshold >= 0 && threshold <= 100 ? threshold : null,
  };
}

// Reuse the normalization applied by the original Learning Scores module.
export function normalized(value) {
  return value.normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]+/gu,'').replace(/[。.!！?？，、;；:：]+$/gu,'').toLowerCase();
}

export function gradeExam(questions, answers) {
  const items=questions.map(question=>{
    const selected=answers[question.id] ?? null;
    const status=selected===null ? 'unanswered' : normalized(selected)===normalized(question.answer) ? 'correct' : 'incorrect';
    return { ...question, selected, status };
  });
  const correctCount=items.filter(item=>item.status==='correct').length;
  const answeredCount=items.filter(item=>item.status!=='unanswered').length;
  return { items, correctCount, answeredCount, totalQuestions:items.length, accuracyPercent:items.length ? Math.round(correctCount*10000/items.length)/100 : 0 };
}

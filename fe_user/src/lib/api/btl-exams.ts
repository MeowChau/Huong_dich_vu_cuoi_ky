import type { AttemptHistoryDetail, AttemptHistorySummary } from "@/lib/learning-history";

export interface BtlExamQuestion {
  id: string;
  prompt: string;
  options: { id: string; text: string }[];
}

export interface BtlExamDraft {
  id: string;
  examId: number;
  title: string;
  hskLevel: number;
  expiresAt: string;
  serverNow: number;
  answers: Record<string, string>;
  questions: BtlExamQuestion[];
}

export interface BtlExamReview extends AttemptHistorySummary {
  answers: Record<string, string>;
  questions: (BtlExamQuestion & { answer: string; status: "correct" | "incorrect" | "unanswered" })[];
}

export function historyReview(detail: BtlExamReview): AttemptHistoryDetail {
  const answers = Object.fromEntries(detail.questions.flatMap((question, index) => (
    detail.answers[question.id] ? [[String(index + 1), detail.answers[question.id]!]] : []
  )));
  const items = detail.questions.map((question, index) => ({
    id: index + 1,
    question: {
      id: index + 1, skill: "READING", type: "MULTIPLE_CHOICE", hskLevel: detail.hskLevel,
      payload: { text: question.prompt, options: question.options },
      correctAnswer: { optionId: question.answer },
    },
  }));
  return {
    ...detail,
    snapshot: {
      version: 1,
      source: { kind: detail.kind, id: detail.sourceId, level: detail.hskLevel, title: detail.title, items },
      answers, writingProgress: {}, speakingAssessments: {},
    },
    result: {
      score: detail.accuracyPercent,
      correctCount: detail.correctCount, gradedCount: detail.gradedCount, totalQuestions: detail.totalQuestions,
      answeredCount: detail.answeredCount, unansweredCount: detail.unansweredCount, ungradedCount: 0,
      questions: detail.questions.map((question, index) => ({
        questionId: String(index + 1), status: question.status, correctAnswers: [question.answer],
      })),
      sections: [{ skill: "Reading", score: detail.accuracyPercent, earned: detail.correctCount,
        possible: detail.totalQuestions, correctCount: detail.correctCount, gradedCount: detail.gradedCount,
        totalQuestions: detail.totalQuestions, complete: true }],
      currentHskLevel: null, previousCurrentHskLevel: null, sourceVersion: "btl",
      hskLevel: detail.hskLevel, estimatedHskLevel: null, previousHskLevel: null,
      totalScore: null, maxScore: 100, passScore: null, eligible: false, passed: false, reasons: [],
    },
  };
}

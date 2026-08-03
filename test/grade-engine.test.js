import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateStudents,
  buildCutoffProfiles,
  calculateWeightedCutoffs,
  roundJudgment,
  roundTo,
} from "../src/grade-engine.js";

test("최종점수는 셋째 자리에서 반올림해 둘째 자리까지 계산한다", () => {
  assert.equal(roundTo(89.495, 2), 89.5);
  assert.equal(roundTo(76.625, 2), 76.63);
});

test("성취도 판정값은 소수점 첫째 자리에서 반올림한다", () => {
  assert.equal(roundJudgment(89.49), 89);
  assert.equal(roundJudgment(89.5), 90);
});

test("35/35/30 가중 분할점수를 계산한다", () => {
  const cutoffs = calculateWeightedCutoffs({
    exam1Cutoffs: { A: 70.2, B: 60.2, C: 50.2, D: 40.2 },
    exam2Cutoffs: { A: 65.2, B: 60.2, C: 55.2, D: 50.2 },
    performanceCutoffs: { A: 90, B: 80, C: 70, D: 60 },
    weights: { exam1: 35, exam2: 35, performance: 30 },
  });
  assert.deepEqual(cutoffs.A, { raw: 74.39, judgment: 74 });
  assert.deepEqual(cutoffs.B, { raw: 66.14, judgment: 66 });
  assert.deepEqual(cutoffs.C, { raw: 57.89, judgment: 58 });
  assert.deepEqual(cutoffs.D, { raw: 49.64, judgment: 50 });
});

test("전출과 자퇴만 분모에서 제외하고 결시는 포함한다", () => {
  const base = {
    classNumber: "1/1",
    studentId: "1",
    exam1: { score: 90 },
    exam2: { score: 90 },
    performances: [{ score: 90 }],
  };
  const students = [
    { ...base, name: "정상", note: "" },
    { ...base, name: "결시", exam2: { score: null, absence: "질병결석" } },
    { ...base, name: "전출", note: "전출" },
    { ...base, name: "자퇴", note: "자퇴" },
  ];
  const result = calculateStudents(students, {
    exam1Cutoffs: { A: 90, B: 80, C: 70, D: 60 },
    exam2Cutoffs: { A: 90, B: 80, C: 70, D: 60 },
    performanceCutoffs: { A: 90, B: 80, C: 70, D: 60 },
    weights: { exam1: 35, exam2: 35, performance: 30 },
    performanceWeights: [100],
    assumeExam2FromExam1: false,
  });
  assert.equal(result.denominator, 2);
  assert.equal(result.achievementDistribution.A.count, 1);
  assert.equal(result.achievementDistribution["확인필요"].count, 1);
});

test("결시명칭 열의 전출과 자퇴를 구분해 표시한다", () => {
  const base = {
    classNumber: "1/1",
    studentId: "1",
    exam1: { score: 90 },
    performances: [{ score: 90 }],
  };
  const students = [
    { ...base, name: "전출학생", exam2: { score: null, absence: "전출" } },
    { ...base, name: "자퇴학생", exam2: { score: null, absence: "자퇴" } },
  ];
  const result = calculateStudents(students, {
    exam1Cutoffs: { A: 90, B: 80, C: 70, D: 60 },
    exam2Cutoffs: { A: 90, B: 80, C: 70, D: 60 },
    performanceCutoffs: { A: 90, B: 80, C: 70, D: 60 },
    weights: { exam1: 35, exam2: 35, performance: 30 },
    performanceWeights: [100],
    assumeExam2FromExam1: false,
  });

  assert.equal(result.denominator, 0);
  assert.equal(
    result.students.find((student) => student.name === "전출학생").status,
    "전출 제외",
  );
  assert.equal(
    result.students.find((student) => student.name === "자퇴학생").status,
    "자퇴 제외",
  );
});
test("1학년 E/I 가중 기준 아래 학생을 I로 판정한다", () => {
  const settings = {
    achievementScheme: "six",
    exam1Cutoffs: { A: 72.79, B: 56.85, C: 41.85, D: 27.3, I: 11.16 },
    exam2Cutoffs: { A: 77.41, B: 61.93, C: 46.93, D: 31.93, I: 11.21 },
    performanceCutoffs: { A: 90, B: 80, C: 70, D: 60, I: 40 },
    weights: { exam1: 35, exam2: 35, performance: 30 },
    performanceWeights: [100],
    assumeExam2FromExam1: false,
  };
  const cutoffs = calculateWeightedCutoffs(settings);
  assert.deepEqual(cutoffs.I, { raw: 19.83, judgment: 20 });

  const result = calculateStudents(
    [
      {
        classNumber: "1/1",
        studentId: "1",
        name: "미도달학생",
        exam1: { score: 10 },
        exam2: { score: 10 },
        performances: [{ score: 40 }],
      },
      {
        classNumber: "1/2",
        studentId: "2",
        name: "도달학생",
        exam1: { score: 20 },
        exam2: { score: 20 },
        performances: [{ score: 20 }],
      },
    ],
    settings,
  );

  assert.equal(result.achievementDistribution.I.count, 1);
  assert.equal(result.achievementDistribution.E.count, 1);
});
test("전체 분할점수 후보는 5점 단위 간격을 유지한다", () => {
  const students = Array.from({ length: 10 }, (_, index) => ({
    classNumber: `1/${index + 1}`,
    studentId: String(index + 1),
    name: `학생${index + 1}`,
    exam1: { score: 100 - index * 8 },
    exam2: { score: 100 - index * 8 },
    performances: [{ score: 100 - index * 5 }],
  }));
  const settings = {
    achievementScheme: "six",
    exam1Cutoffs: { A: 80, B: 70, C: 60, D: 50, I: 30 },
    exam2Cutoffs: { A: 80, B: 70, C: 60, D: 50, I: 30 },
    performanceCutoffs: { A: 90, B: 80, C: 70, D: 60, I: 40 },
    weights: { exam1: 30, exam2: 30, performance: 40 },
    performanceWeights: [100],
    assumeExam2FromExam1: false,
  };

  const profiles = buildCutoffProfiles(students, settings, 20, "exam2");

  assert.ok(profiles.length > 0);
  profiles.forEach((profile) => {
    assert.ok(profile.gaps.every((gap) => gap > 0 && gap % 5 === 0));
    assert.ok(profile.cutoffs.A > profile.cutoffs.B);
    assert.ok(profile.cutoffs.B > profile.cutoffs.C);
    assert.ok(profile.cutoffs.C > profile.cutoffs.D);
    assert.ok(profile.cutoffs.D > profile.cutoffs.I);
  });
});
test("전체 후보는 기존 B 경계 아래까지 A를 탐색할 수 있다", () => {
  const students = Array.from({ length: 10 }, (_, index) => ({
    classNumber: `2/${index + 1}`,
    studentId: String(index + 1),
    name: `학생${index + 1}`,
    exam1: { score: 100 - index * 10 },
    exam2: { score: 100 - index * 10 },
    performances: [{ score: 100 - index * 10 }],
  }));
  const settings = {
    achievementScheme: "five",
    exam1Cutoffs: { A: 90, B: 80, C: 70, D: 60 },
    exam2Cutoffs: { A: 90, B: 80, C: 70, D: 60 },
    performanceCutoffs: { A: 90, B: 80, C: 70, D: 60 },
    weights: { exam1: 0, exam2: 100, performance: 0 },
    performanceWeights: [100],
    assumeExam2FromExam1: false,
  };

  const [profile] = buildCutoffProfiles(students, settings, 50, "exam2");

  assert.equal(profile.aPercent, 50);
  assert.ok(profile.cutoffs.A < settings.exam2Cutoffs.B);
});
test("제공된 학기말 최종 분할점수를 직접 판정 기준으로 사용한다", () => {
  const settings = {
    achievementScheme: "six",
    exam1Cutoffs: { A: 90, B: 80, C: 70, D: 60, I: 40 },
    exam2Cutoffs: { A: 90, B: 80, C: 70, D: 60, I: 40 },
    performanceCutoffs: { A: 90, B: 80, C: 70, D: 60, I: 40 },
    finalCutoffs: { A: 81, B: 68, C: 55, D: 42, I: 23 },
    weights: { exam1: 30, exam2: 30, performance: 40 },
    performanceWeights: [100],
    assumeExam2FromExam1: false,
  };
  const students = [
    {
      classNumber: "1/1",
      studentId: "1",
      name: "경계학생",
      exam1: { score: 81 },
      exam2: { score: 81 },
      performances: [{ score: 80 }],
    },
    {
      classNumber: "1/2",
      studentId: "2",
      name: "경계미만학생",
      exam1: { score: 80 },
      exam2: { score: 80 },
      performances: [{ score: 80 }],
    },
  ];

  const result = calculateStudents(students, settings);

  assert.deepEqual(result.weightedCutoffs.A, { raw: 81, judgment: 81 });
  assert.equal(result.students.find((student) => student.name === "경계학생").achievement, "A");
  assert.equal(result.students.find((student) => student.name === "경계미만학생").achievement, "B");
});
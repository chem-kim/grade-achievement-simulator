const FIVE_LEVEL_ACHIEVEMENTS = ["A", "B", "C", "D", "E"];
const SIX_LEVEL_ACHIEVEMENTS = ["A", "B", "C", "D", "E", "I"];
const EXCLUDED_STATUSES = ["전출", "자퇴"];

export function roundTo(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function roundJudgment(value) {
  if (!Number.isFinite(value)) return null;
  return Math.floor(value + 0.5);
}

export function isExcluded(student) {
  const statusText = [
    student.academicStatus,
    student.note,
    student.exam1?.absence,
    student.exam1?.note,
    student.exam2?.absence,
    student.exam2?.note,
    ...(student.performances || []).flatMap((item) => [item?.absence, item?.note]),
  ]
    .filter(Boolean)
    .join(" ");

  return EXCLUDED_STATUSES.some((status) => statusText.includes(status));
}

export function calculateWeightedCutoffs({
  exam1Cutoffs,
  exam2Cutoffs,
  performanceCutoffs,
  weights,
  achievementScheme = "five",
}) {
  const result = {};
  const levels = achievementScheme === "six" ? ["A", "B", "C", "D", "I"] : ["A", "B", "C", "D"];

  for (const level of levels) {
    const raw =
      exam1Cutoffs[level] * (weights.exam1 / 100) +
      exam2Cutoffs[level] * (weights.exam2 / 100) +
      performanceCutoffs[level] * (weights.performance / 100);
    result[level] = {
      raw: roundTo(raw, 2),
      judgment: roundJudgment(raw),
    };
  }
  return result;
}

export function getAchievement(judgmentScore, cutoffs, achievementScheme = "five") {
  if (!Number.isFinite(judgmentScore)) return "확인필요";
  if (judgmentScore >= cutoffs.A.judgment) return "A";
  if (judgmentScore >= cutoffs.B.judgment) return "B";
  if (judgmentScore >= cutoffs.C.judgment) return "C";
  if (judgmentScore >= cutoffs.D.judgment) return "D";
  if (achievementScheme === "six") {
    return judgmentScore >= cutoffs.I.judgment ? "E" : "I";
  }
  return "E";
}

export function getGrade(rank, denominator) {
  if (!Number.isFinite(rank) || denominator <= 0) return "확인필요";
  const ratio = rank / denominator;
  if (ratio <= 0.1) return "1";
  if (ratio <= 0.34) return "2";
  if (ratio <= 0.66) return "3";
  if (ratio <= 0.9) return "4";
  return "5";
}

export function calculateStudents(students, settings) {
  const achievementScheme = settings.achievementScheme || "five";
  const weightedCutoffs = settings.finalCutoffs
    ? buildDirectFinalCutoffs(settings.finalCutoffs, achievementScheme)
    : calculateWeightedCutoffs({ ...settings, achievementScheme });
  const performanceWeights = settings.performanceWeights;
  const denominator = students.filter((student) => !isExcluded(student)).length;

  const calculated = students.map((student) => {
    const excluded = isExcluded(student);
    const exam1Score = toFiniteScore(student.exam1?.score);
    let exam2Score = toFiniteScore(student.exam2?.score);

    if (
      !Number.isFinite(exam2Score) &&
      settings.assumeExam2FromExam1 &&
      Number.isFinite(exam1Score)
    ) {
      exam2Score = exam1Score;
    }

    const performanceScores = (student.performances || []).map((item) =>
      toFiniteScore(item?.score),
    );
    const performanceComplete =
      performanceWeights.length > 0 &&
      performanceWeights.every((_, index) => Number.isFinite(performanceScores[index]));

    const performanceScore = performanceComplete
      ? roundTo(
          performanceScores.reduce(
            (sum, score, index) => sum + score * (performanceWeights[index] / 100),
            0,
          ),
          2,
        )
      : null;

    const complete =
      Number.isFinite(exam1Score) &&
      Number.isFinite(exam2Score) &&
      Number.isFinite(performanceScore);

    const finalScore = complete
      ? roundTo(
          exam1Score * (settings.weights.exam1 / 100) +
            exam2Score * (settings.weights.exam2 / 100) +
            performanceScore * (settings.weights.performance / 100),
          2,
        )
      : null;
    const judgmentScore = roundJudgment(finalScore);

    return {
      ...student,
      excluded,
      exam1Score,
      exam2Score,
      performanceScore,
      finalScore,
      judgmentScore,
      achievement: excluded
        ? "제외"
        : getAchievement(judgmentScore, weightedCutoffs, achievementScheme),
      status: buildStudentStatus(student, {
        excluded,
        complete,
        exam1Score,
        exam2Score,
        performanceScores,
        assumedExam2:
          !Number.isFinite(toFiniteScore(student.exam2?.score)) &&
          Number.isFinite(exam2Score),
      }),
      rank: null,
      grade: excluded ? "제외" : "확인필요",
    };
  });

  const ranked = calculated
    .filter((student) => !student.excluded && Number.isFinite(student.finalScore))
    .sort((a, b) => b.finalScore - a.finalScore);

  let previousScore = null;
  let previousRank = 0;
  ranked.forEach((student, index) => {
    if (student.finalScore !== previousScore) {
      previousRank = index + 1;
      previousScore = student.finalScore;
    }
    student.rank = previousRank;
    student.grade = getGrade(previousRank, denominator);
  });

  const distributions = buildDistributions(calculated, denominator, achievementScheme);

  return {
    students: calculated.sort(sortStudents),
    denominator,
    weightedCutoffs,
    achievementDistribution: distributions.achievement,
    gradeDistribution: distributions.grade,
  };
}

function buildDirectFinalCutoffs(finalCutoffs, achievementScheme) {
  const levels =
    achievementScheme === "six"
      ? ["A", "B", "C", "D", "I"]
      : ["A", "B", "C", "D"];
  return Object.fromEntries(
    levels.map((level) => {
      const raw = Number(finalCutoffs[level]);
      if (!Number.isFinite(raw)) {
        throw new Error(`${level} 학기말 최종 분할점수가 없습니다.`);
      }
      return [level, { raw: roundTo(raw, 2), judgment: roundJudgment(raw) }];
    }),
  );
}

export function simulateExam2ACutoff(students, settings, targetPercent) {
  const denominator = students.filter((student) => !isExcluded(student)).length;
  if (denominator === 0) return [];

  const candidates = [];
  const minimum = Math.max(40, Math.ceil(settings.exam2Cutoffs.B * 10) / 10);

  for (let cutoff = minimum; cutoff <= 100.0001; cutoff += 0.1) {
    const exam2Cutoffs = { ...settings.exam2Cutoffs, A: roundTo(cutoff, 1) };
    const result = calculateStudents(students, { ...settings, exam2Cutoffs });
    const aCount = result.achievementDistribution.A.count;
    const percent = roundTo((aCount / denominator) * 100, 1);
    candidates.push({
      cutoff: roundTo(cutoff, 1),
      count: aCount,
      percent,
      difference: roundTo(percent - targetPercent, 1),
    });
  }

  return candidates
    .sort(
      (a, b) =>
        Math.abs(a.difference) - Math.abs(b.difference) ||
        Math.abs(a.cutoff - settings.exam2Cutoffs.A) -
          Math.abs(b.cutoff - settings.exam2Cutoffs.A),
    )
    .filter(
      (candidate, index, list) =>
        index ===
        list.findIndex(
          (item) => item.count === candidate.count && item.percent === candidate.percent,
        ),
    )
    .slice(0, 7);
}

export function simulatePerformanceACutoff(students, settings, targetPercent) {
  const denominator = students.filter((student) => !isExcluded(student)).length;
  if (denominator === 0) return [];

  const candidates = [];
  const minimum = Math.max(40, Math.ceil(settings.performanceCutoffs.B * 10) / 10);
  for (let cutoff = minimum; cutoff <= 100.0001; cutoff += 0.1) {
    const performanceCutoffs = {
      ...settings.performanceCutoffs,
      A: roundTo(cutoff, 1),
    };
    const result = calculateStudents(students, { ...settings, performanceCutoffs });
    const aCount = result.achievementDistribution.A.count;
    const percent = roundTo((aCount / denominator) * 100, 1);
    candidates.push({
      cutoff: roundTo(cutoff, 1),
      count: aCount,
      percent,
      difference: roundTo(percent - targetPercent, 1),
    });
  }

  return candidates
    .sort(
      (a, b) =>
        Math.abs(a.difference) - Math.abs(b.difference) ||
        Math.abs(a.cutoff - settings.performanceCutoffs.A) -
          Math.abs(b.cutoff - settings.performanceCutoffs.A),
    )
    .filter(
      (candidate, index, list) =>
        index ===
        list.findIndex(
          (item) => item.count === candidate.count && item.percent === candidate.percent,
        ),
    )
    .slice(0, 7);
}

export function simulatePerformanceICutoff(students, settings) {
  const denominator = students.filter((student) => !isExcluded(student)).length;
  if (denominator === 0 || settings.achievementScheme !== "six") return [];

  const candidates = [];
  const maximum = Math.min(100, settings.performanceCutoffs.D);
  for (let cutoff = 0; cutoff <= maximum + 0.0001; cutoff += 0.1) {
    const performanceCutoffs = {
      ...settings.performanceCutoffs,
      I: roundTo(cutoff, 1),
    };
    const result = calculateStudents(students, { ...settings, performanceCutoffs });
    const item = result.achievementDistribution.I;
    candidates.push({
      cutoff: roundTo(cutoff, 1),
      count: item.count,
      percent: item.percent,
      finalBoundary: result.weightedCutoffs.I.judgment,
    });
  }

  return candidates
    .sort((a, b) => a.count - b.count || b.cutoff - a.cutoff)
    .filter(
      (candidate, index, list) =>
        index ===
        list.findIndex(
          (item) =>
            item.count === candidate.count &&
            item.finalBoundary === candidate.finalBoundary,
        ),
    )
    .slice(0, 7);
}
export function simulateExam2ICutoff(students, settings) {
  const denominator = students.filter((student) => !isExcluded(student)).length;
  if (denominator === 0 || settings.achievementScheme !== "six") return [];

  const candidates = [];
  const maximum = Math.min(100, settings.exam2Cutoffs.D);
  for (let cutoff = 0; cutoff <= maximum + 0.0001; cutoff += 0.1) {
    const exam2Cutoffs = { ...settings.exam2Cutoffs, I: roundTo(cutoff, 1) };
    const result = calculateStudents(students, { ...settings, exam2Cutoffs });
    const item = result.achievementDistribution.I;
    candidates.push({
      cutoff: roundTo(cutoff, 1),
      count: item.count,
      percent: item.percent,
      finalBoundary: result.weightedCutoffs.I.judgment,
    });
  }

  return candidates
    .sort((a, b) => a.count - b.count || b.cutoff - a.cutoff)
    .filter(
      (candidate, index, list) =>
        index ===
        list.findIndex(
          (item) =>
            item.count === candidate.count &&
            item.finalBoundary === candidate.finalBoundary,
        ),
    )
    .slice(0, 7);
}

export function buildCutoffProfiles(
  students,
  settings,
  targetPercent,
  adjustmentTarget = "exam2",
) {
  const adjustsPerformance = adjustmentTarget === "performance";
  const gapCount = settings.achievementScheme === "six" ? 4 : 3;
  const baseResult = calculateStudents(students, settings);
  const aCandidates = simulateFullProfileACutoffs(
    baseResult,
    settings,
    targetPercent,
    adjustsPerformance,
  );
  if (!aCandidates.length) return [];

  const originalCutoffs = adjustsPerformance
    ? settings.performanceCutoffs
    : settings.exam2Cutoffs;
  const gapCombinations = buildGapCombinations(gapCount);
  let safeICutoff = null;

  if (settings.achievementScheme === "six") {
    const iCandidates = adjustsPerformance
      ? simulatePerformanceICutoff(students, settings)
      : simulateExam2ICutoff(students, settings);
    safeICutoff = iCandidates.find((candidate) => candidate.count === 0)?.cutoff ?? null;
  }

  const profiles = aCandidates.flatMap((aCandidate) =>
    gapCombinations.flatMap((gaps) => {
      const cutoffs = { ...originalCutoffs, A: aCandidate.cutoff };
      let boundary = aCandidate.cutoff;
      const levels =
        settings.achievementScheme === "six"
          ? ["B", "C", "D", "I"]
          : ["B", "C", "D"];

      levels.forEach((level, index) => {
        boundary = roundTo(boundary - gaps[index], 1);
        cutoffs[level] = boundary;
      });
      if (boundary < 0) return [];

      const candidateSettings = adjustsPerformance
        ? { ...settings, performanceCutoffs: cutoffs }
        : { ...settings, exam2Cutoffs: cutoffs };
      const weightedCutoffs = calculateWeightedCutoffs(candidateSettings);
      const achievement = buildAchievementDistributionForCutoffs(
        baseResult.students,
        baseResult.denominator,
        weightedCutoffs,
        settings.achievementScheme,
      );
      const originalDistance = ["B", "C", "D"].reduce(
        (sum, level) => sum + Math.abs(cutoffs[level] - originalCutoffs[level]),
        0,
      );
      const iCount = achievement.I?.count ?? 0;
      const iDistance =
        safeICutoff === null ? 0 : Math.abs((cutoffs.I ?? 0) - safeICutoff);
      const gapVariation = Math.max(...gaps) - Math.min(...gaps);

      return [{
        cutoffs,
        gaps,
        distribution: achievement,
        aCount: achievement.A.count,
        aPercent: achievement.A.percent,
        iCount,
        iPercent: achievement.I?.percent ?? 0,
        score:
          Math.abs(achievement.A.percent - targetPercent) * 100 +
          iCount * 1000 +
          iDistance * 4 +
          gapVariation +
          originalDistance * 0.05,
      }];
    }),
  );

  const hasZeroI = profiles.some((profile) => profile.iCount === 0);
  return profiles
    .filter(
      (profile) =>
        settings.achievementScheme !== "six" || !hasZeroI || profile.iCount === 0,
    )
    .sort((a, b) => a.score - b.score)
    .filter(
      (profile, index, list) =>
        index ===
        list.findIndex(
          (item) => JSON.stringify(item.cutoffs) === JSON.stringify(profile.cutoffs),
        ),
    )
    .slice(0, 5);
}

function simulateFullProfileACutoffs(
  baseResult,
  settings,
  targetPercent,
  adjustsPerformance,
) {
  const denominator = baseResult.denominator;
  if (denominator === 0) return [];

  const candidates = [];
  const originalCutoffs = adjustsPerformance
    ? settings.performanceCutoffs
    : settings.exam2Cutoffs;
  for (let cutoff = 40; cutoff <= 100.0001; cutoff += 0.1) {
    const adjustedCutoffs = { ...originalCutoffs, A: roundTo(cutoff, 1) };
    const candidateSettings = adjustsPerformance
      ? { ...settings, performanceCutoffs: adjustedCutoffs }
      : { ...settings, exam2Cutoffs: adjustedCutoffs };
    const weightedCutoffs = calculateWeightedCutoffs(candidateSettings);
    const count = baseResult.students.filter(
      (student) =>
        !student.excluded &&
        Number.isFinite(student.judgmentScore) &&
        student.judgmentScore >= weightedCutoffs.A.judgment,
    ).length;
    candidates.push({
      cutoff: roundTo(cutoff, 1),
      count,
      percent: roundTo((count / denominator) * 100, 1),
      difference: roundTo((count / denominator) * 100 - targetPercent, 1),
      finalBoundary: weightedCutoffs.A.judgment,
    });
  }

  return candidates
    .sort(
      (a, b) =>
        Math.abs(a.difference) - Math.abs(b.difference) ||
        Math.abs(a.cutoff - originalCutoffs.A) -
          Math.abs(b.cutoff - originalCutoffs.A),
    )
    .filter(
      (candidate, index, list) =>
        index ===
        list.findIndex((item) => item.finalBoundary === candidate.finalBoundary),
    )
    .slice(0, 12);
}

function buildAchievementDistributionForCutoffs(
  students,
  denominator,
  weightedCutoffs,
  achievementScheme,
) {
  const levels =
    achievementScheme === "six"
      ? SIX_LEVEL_ACHIEVEMENTS
      : FIVE_LEVEL_ACHIEVEMENTS;
  const distribution = Object.fromEntries(
    [...levels, "확인필요"].map((level) => [level, { count: 0, percent: 0 }]),
  );

  students
    .filter((student) => !student.excluded)
    .forEach((student) => {
      const achievement = getAchievement(
        student.judgmentScore,
        weightedCutoffs,
        achievementScheme,
      );
      distribution[achievement].count += 1;
    });

  Object.values(distribution).forEach((item) => {
    item.percent = denominator
      ? roundTo((item.count / denominator) * 100, 1)
      : 0;
  });
  return distribution;
}

function buildGapCombinations(length) {
  const combinations = [];
  const gapOptions = [5, 10, 15, 20];
  const visit = (current) => {
    if (current.length === length) {
      combinations.push(current);
      return;
    }
    gapOptions.forEach((gap) => visit([...current, gap]));
  };
  visit([]);
  return combinations;
}
function buildStudentStatus(student, state) {
  if (state.excluded) {
    const text = [
      student.academicStatus,
      student.note,
      student.exam1?.absence,
      student.exam1?.note,
      student.exam2?.absence,
      student.exam2?.note,
      ...(student.performances || []).flatMap((item) => [
        item?.absence,
        item?.note,
      ]),
    ]
      .filter(Boolean)
      .join(" ");
    return text.includes("자퇴") ? "자퇴 제외" : "전출 제외";
  }

  const messages = [];
  const absenceText = [
    student.exam1?.absence,
    student.exam2?.absence,
    ...(student.performances || []).map((item) => item?.absence),
  ]
    .filter(Boolean)
    .join(", ");

  if (absenceText) messages.push(`결시: ${absenceText}`);
  if (!Number.isFinite(state.exam1Score)) messages.push("1회 점수 누락");
  if (!Number.isFinite(state.exam2Score)) messages.push("2회 점수 누락");
  if (state.performanceScores.some((score) => !Number.isFinite(score))) {
    messages.push("수행 점수 누락");
  }
  if (state.assumedExam2) messages.push("2회 예상값");
  if (!state.complete && messages.length === 0) messages.push("확인필요");

  return messages.length ? messages.join(" · ") : "정상";
}

function buildDistributions(students, denominator, achievementScheme) {
  const levels =
    achievementScheme === "six" ? SIX_LEVEL_ACHIEVEMENTS : FIVE_LEVEL_ACHIEVEMENTS;
  const achievement = Object.fromEntries(
    [...levels, "확인필요"].map((value) => [
      value,
      { count: 0, percent: 0 },
    ]),
  );
  const grade = Object.fromEntries(
    ["1", "2", "3", "4", "5", "확인필요"].map((value) => [
      value,
      { count: 0, percent: 0 },
    ]),
  );

  students
    .filter((student) => !student.excluded)
    .forEach((student) => {
      achievement[student.achievement].count += 1;
      grade[student.grade].count += 1;
    });

  for (const distribution of [achievement, grade]) {
    Object.values(distribution).forEach((item) => {
      item.percent = denominator ? roundTo((item.count / denominator) * 100, 1) : 0;
    });
  }

  return { achievement, grade };
}

function sortStudents(a, b) {
  if (a.excluded !== b.excluded) return a.excluded ? 1 : -1;
  if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
  if (a.rank !== null) return -1;
  if (b.rank !== null) return 1;
  return String(a.classNumber || "").localeCompare(String(b.classNumber || ""), "ko");
}

function toFiniteScore(value) {
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
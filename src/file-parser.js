import * as XLSX from "xlsx";

export const FILE_ROLES = {
  exam1: "1회고사 점수",
  exam2: "2회고사 점수",
  performance: "수행평가 점수",
  cutoff1: "1회고사 분할점수",
  cutoff2: "2회고사 분할점수",
  finalCutoff: "학기말 최종 분할점수",
  ignore: "사용 안 함",
};

export async function parseUploadedFile(file) {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(firstSheet, {
    header: 1,
    defval: "",
    raw: false,
  });
  const role = detectRole(file.name, rows);

  return {
    id: crypto.randomUUID(),
    file,
    name: file.name,
    rows,
    role,
    parsed:
      role === "finalCutoff"
        ? parseFinalCutoffRows(rows)
        : role.startsWith("cutoff")
          ? parseCutoffRows(rows)
          : parseScoreRows(rows),
    error: null,
    performanceWeight: null,
  };
}

export function reparseForRole(item, role) {
  return {
    ...item,
    role,
    parsed:
      role === "finalCutoff"
        ? parseFinalCutoffRows(item.rows)
        : role.startsWith("cutoff")
          ? parseCutoffRows(item.rows)
          : role === "ignore"
            ? null
            : parseScoreRows(item.rows),
  };
}

export function detectRole(filename, rows) {
  const text = `${filename} ${rows
    .slice(0, 15)
    .flat()
    .join(" ")}`.replace(/\s+/g, " ");

  if (/학기말\s*최종\s*추정\s*분할점수|학기말\s*추정\s*분할점수/.test(text)) {
    return "finalCutoff";
  }
  if (text.includes("성취수준/A/B") || text.includes("성취수준/A")) {
    if (/1회|중간/.test(filename)) return "cutoff1";
    if (/2회|기말/.test(filename)) return "cutoff2";
    return "cutoff1";
  }
  if (/수행평가|수행 평가/.test(text)) return "performance";
  if (/고사\s*:\s*2회|2회고사|2차고사|기말/.test(text)) return "exam2";
  if (/고사\s*:\s*1회|1회고사|1차고사|중간/.test(text)) return "exam1";
  return "exam1";
}

export function parseScoreRows(rows) {
  const headerIndex = rows.findIndex((row) => {
    const normalized = row.map(normalizeHeader);
    return normalized.includes("성명") && normalized.some((value) => value === "점수");
  });

  if (headerIndex < 0) {
    throw new Error("성명과 점수 열을 찾지 못했습니다.");
  }

  const headers = rows[headerIndex].map(normalizeHeader);
  const columns = {
    classNumber: findHeader(headers, ["반/번호", "반번호", "번호"]),
    studentId: findHeader(headers, ["학번", "개인번호", "학생번호"], [1]),
    name: findHeader(headers, ["성명", "이름"]),
    score: findHeader(headers, ["점수"]),
    absence: findHeader(headers, ["결시명칭", "결시", "결시사유"]),
    note: findHeader(headers, ["비고", "학적", "학적상태"]),
  };

  if (columns.name < 0 || columns.score < 0) {
    throw new Error("학생 성명 또는 점수 열을 확인할 수 없습니다.");
  }

  return rows
    .slice(headerIndex + 1)
    .map((row) => ({
      classNumber: cleanCell(row[columns.classNumber]),
      studentId: cleanCell(row[columns.studentId]),
      name: cleanCell(row[columns.name]),
      score: parseScore(row[columns.score]),
      absence: cleanCell(row[columns.absence]),
      note: cleanCell(row[columns.note]),
    }))
    .filter(
      (row) =>
        row.name &&
        row.name !== "성명" &&
        (/^\d+\s*\/\s*\d+$/.test(row.classNumber) ||
          /^\d{4,}$/.test(row.studentId)),
    );
}

export function parseCutoffRows(rows) {
  const headerIndex = rows.findIndex((row) =>
    row.some((cell) => normalizeHeader(cell).includes("성취수준/A/B")),
  );
  if (headerIndex < 0) throw new Error("분할점수 헤더를 찾지 못했습니다.");

  const headers = rows[headerIndex].map(normalizeHeader);
  const indexes = {
    label: 0,
    A: headers.findIndex((value) => value.includes("A/B")),
    B: headers.findIndex((value) => value.includes("B/C")),
    C: headers.findIndex((value) => value.includes("C/D")),
    D: headers.findIndex((value) => value.includes("D/E")),
    I: headers.findIndex(
      (value) => value.includes("E/미도달") || value.includes("E/I"),
    ),
  };
  const averageRow =
    rows.slice(headerIndex + 1).find((row) => String(row[indexes.label]).includes("평균")) ||
    rows[headerIndex + 1];

  const cutoffs = {};
  const hasI =
    indexes.I >= 0 && String(averageRow?.[indexes.I] ?? "").trim() !== "";
  const levels = hasI ? ["A", "B", "C", "D", "I"] : ["A", "B", "C", "D"];
  for (const level of levels) {
    const value = Number(String(averageRow?.[indexes[level]] ?? "").replace(/,/g, ""));
    if (!Number.isFinite(value)) throw new Error(`${level} 분할점수를 읽지 못했습니다.`);
    cutoffs[level] = value;
  }
  return cutoffs;
}

export function parseFinalCutoffRows(rows) {
  const boundaryHeaderIndex = rows.findIndex((row) => {
    const normalized = row.map(normalizeHeader);
    return normalized.includes("A/B") && normalized.includes("B/C");
  });
  if (boundaryHeaderIndex < 0) {
    throw new Error("학기말 분할점수 경계 헤더를 찾지 못했습니다.");
  }

  const boundaryHeaders = rows[boundaryHeaderIndex].map(normalizeHeader);
  const indexes = {
    A: boundaryHeaders.indexOf("A/B"),
    B: boundaryHeaders.indexOf("B/C"),
    C: boundaryHeaders.indexOf("C/D"),
    D: boundaryHeaders.indexOf("D/E"),
    I: boundaryHeaders.findIndex(
      (value) => value.includes("E/미도달") || value === "E/I",
    ),
  };
  const detailHeaderIndex = rows.findIndex((row) =>
    row.some((cell) => normalizeHeader(cell).includes("정기시험/수행평가구분")),
  );
  const detailHeaders = rows[detailHeaderIndex]?.map(normalizeHeader) || [];
  const categoryIndex = detailHeaders.findIndex((value) =>
    value.includes("정기시험/수행평가구분"),
  );
  const weightIndex = detailHeaders.indexOf("반영비율");
  const itemIndex = detailHeaders.indexOf("고사/영역");
  const dataRows = rows.slice(boundaryHeaderIndex + 1);
  const finalRow = dataRows.find((row) =>
    row.some((cell) => normalizeHeader(cell).includes("학기말최종추정분할점수")),
  );
  if (!finalRow) throw new Error("학기말 최종 추정분할점수 행을 찾지 못했습니다.");
  // E/미도달 칸이 비어 있으면(미도달 대상이 없는 과목) A~D만 사용한다.
  const levels =
    indexes.I >= 0 && parseNumericCell(finalRow[indexes.I]) !== null
      ? ["A", "B", "C", "D", "I"]
      : ["A", "B", "C", "D"];

  const exam1Row = dataRows.find((row) =>
    /1회고사|1차고사|중간/.test(String(row[itemIndex] ?? "")),
  );
  const exam2Row = dataRows.find((row) =>
    /2회고사|2차고사|기말/.test(String(row[itemIndex] ?? "")),
  );
  const performanceRows = dataRows.filter((row) =>
    normalizeHeader(row[categoryIndex]).includes("수행평가"),
  );
  const exam1Weight = parseNumericCell(exam1Row?.[weightIndex]);
  const exam2Weight = parseNumericCell(exam2Row?.[weightIndex]);
  const performanceWeight = performanceRows.reduce(
    (sum, row) => sum + (parseNumericCell(row[weightIndex]) ?? 0),
    0,
  );

  return {
    finalCutoffs: readBoundaryCutoffs(finalRow, indexes, levels),
    exam1Cutoffs: exam1Row ? readBoundaryCutoffs(exam1Row, indexes, levels) : null,
    exam2Cutoffs: exam2Row ? readBoundaryCutoffs(exam2Row, indexes, levels) : null,
    performanceCutoffs: performanceRows.length
      ? combinePerformanceCutoffs(performanceRows, indexes, levels, weightIndex)
      : null,
    weights:
      Number.isFinite(exam1Weight) &&
      Number.isFinite(exam2Weight) &&
      performanceWeight > 0
        ? { exam1: exam1Weight, exam2: exam2Weight, performance: performanceWeight }
        : null,
  };
}

function readBoundaryCutoffs(row, indexes, levels) {
  const cutoffs = {};
  levels.forEach((level) => {
    const value = parseNumericCell(row?.[indexes[level]]);
    if (!Number.isFinite(value)) {
      throw new Error(`${level} 분할점수를 읽지 못했습니다.`);
    }
    cutoffs[level] = value;
  });
  return cutoffs;
}

function combinePerformanceCutoffs(rows, indexes, levels, weightIndex) {
  const weights = rows.map((row) => parseNumericCell(row[weightIndex]) ?? 0);
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return readBoundaryCutoffs(rows[0], indexes, levels);

  return Object.fromEntries(
    levels.map((level) => [
      level,
      rows.reduce((sum, row, index) => {
        const value = parseNumericCell(row[indexes[level]]);
        if (!Number.isFinite(value)) {
          throw new Error(`수행평가 ${level} 분할점수를 읽지 못했습니다.`);
        }
        return sum + value * (weights[index] / total);
      }, 0),
    ]),
  );
}

function parseNumericCell(value) {
  if (value === "" || value === undefined || value === null) return null;
  const number = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(number) ? number : null;
}

function normalizeHeader(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/[()]/g, "");
}

function findHeader(headers, exactNames, fallback = []) {
  const index = headers.findIndex((header) => exactNames.includes(header));
  if (index >= 0) return index;
  return fallback.find((candidate) => candidate < headers.length) ?? -1;
}

function cleanCell(value) {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

function parseScore(value) {
  if (value === "" || value === undefined || value === null) return null;
  const number = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(number) ? number : null;
}

export function buildStudentDataset(scoreFiles, assumeExam2FromExam1) {
  const exam1File = scoreFiles.find((item) => item.role === "exam1");
  const exam2File = scoreFiles.find((item) => item.role === "exam2");
  const performanceFiles = scoreFiles.filter((item) => item.role === "performance");
  const baseRows = exam2File?.parsed || (assumeExam2FromExam1 ? exam1File?.parsed : null) || [];
  const issues = [];

  const exam1Index = makeStudentIndex(exam1File?.parsed || []);
  const exam2Index = makeStudentIndex(exam2File?.parsed || []);
  const performanceIndexes = performanceFiles.map((file) => makeStudentIndex(file.parsed || []));

  const students = baseRows.map((baseRow) => {
    const exam1 = findStudent(exam1Index, baseRow);
    const exam2 = findStudent(exam2Index, baseRow);
    const performances = performanceIndexes.map((index) => findStudent(index, baseRow));

    if (!exam1 && exam1File) {
      issues.push(makeIssue("1회 자료 없음", baseRow, "2회고사 명단에는 있으나 1회고사 자료에서 찾지 못했습니다."));
    }
    if (!exam2 && exam2File) {
      issues.push(makeIssue("2회 자료 없음", baseRow, "기준 명단 학생의 2회고사 점수를 찾지 못했습니다."));
    }
    performances.forEach((row, index) => {
      if (!row) {
        issues.push(
          makeIssue(
            "수행 자료 없음",
            baseRow,
            `${performanceFiles[index].name}에서 학생을 찾지 못했습니다.`,
          ),
        );
      }
    });

    return {
      key: studentKey(baseRow),
      classNumber: baseRow.classNumber,
      studentId: baseRow.studentId,
      name: baseRow.name,
      academicStatus: baseRow.note,
      note: baseRow.note,
      exam1,
      exam2,
      performances,
    };
  });

  collectExtraRows(exam1File, baseRows, issues, "1회에만 존재");
  performanceFiles.forEach((file) =>
    collectExtraRows(file, baseRows, issues, "수행에만 존재"),
  );

  students.forEach((student) => {
    const scoreRows = [student.exam1, student.exam2, ...student.performances].filter(Boolean);
    const absences = scoreRows.filter((row) => row.absence);
    if (absences.length) {
      issues.push(
        makeIssue(
          "결시 확인",
          student,
          absences.map((row) => row.absence).join(", "),
          "분모 포함",
        ),
      );
    }
  });

  return { students, issues, performanceFiles };
}

function makeStudentIndex(rows) {
  const byId = new Map();
  const byClass = new Map();
  rows.forEach((row) => {
    if (row.studentId) byId.set(`${row.studentId}|${row.name}`, row);
    if (row.classNumber) byClass.set(`${row.classNumber}|${row.name}`, row);
  });
  return { byId, byClass, rows };
}

function findStudent(index, row) {
  if (row.studentId) {
    const matched = index.byId.get(`${row.studentId}|${row.name}`);
    if (matched) return matched;
  }
  if (row.classNumber) return index.byClass.get(`${row.classNumber}|${row.name}`) || null;
  return index.rows.find((candidate) => candidate.name === row.name) || null;
}

function studentKey(row) {
  return row.studentId
    ? `${row.studentId}|${row.name}`
    : `${row.classNumber}|${row.name}`;
}

function collectExtraRows(file, baseRows, issues, type) {
  if (!file) return;
  const baseIndex = makeStudentIndex(baseRows);
  file.parsed.forEach((row) => {
    if (!findStudent(baseIndex, row)) {
      issues.push(makeIssue(type, row, `${file.name}에는 있으나 2회고사 기준 명단에 없습니다.`));
    }
  });
}

function makeIssue(type, student, detail, handling = "확인필요") {
  return {
    type,
    classNumber: student.classNumber || "",
    name: student.name || "",
    detail,
    handling,
  };
}

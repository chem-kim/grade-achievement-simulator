import "./styles.css";
import { createIcons, icons } from "lucide";
import * as XLSX from "xlsx";
import {
  calculateStudents,
  buildCutoffProfiles,
  simulateExam2ACutoff,
  simulateExam2ICutoff,
  simulatePerformanceACutoff,
  simulatePerformanceICutoff,
  roundTo,
} from "./grade-engine.js";
import {
  FILE_ROLES,
  buildStudentDataset,
  parseUploadedFile,
  reparseForRole,
} from "./file-parser.js";

const state = {
  files: [],
  mode: "final",
  achievementScheme: "five",
  adjustmentTarget: "exam2",
  result: null,
  issues: [],
  settings: null,
  simulationCandidates: [],
  cutoffProfiles: [],
};

const els = Object.fromEntries(
  [
    "file-input",
    "drop-zone",
    "file-list",
    "file-count",
    "simulation-option",
    "adjustment-target-group",
    "assume-exam2",
    "perf-cutoff-i-row",
    "perf-cutoff-i",
    "target-a-group",
    "i-goal-info",
    "exam1-weight",
    "exam2-weight",
    "performance-weight",
    "term-weight-sum",
    "performance-settings",
    "performance-weight-sum",
    "perf-cutoff-a",
    "perf-cutoff-b",
    "perf-cutoff-c",
    "perf-cutoff-d",
    "target-a",
    "target-a-range",
    "calculate-button",
    "action-message",
    "reset-button",
    "result-empty",
    "result-content",
    "metric-grid",
    "achievement-denominator",
    "achievement-chart",
    "grade-chart",
    "cutoff-result-grid",
    "cutoff-source-label",
    "validation-metrics",
    "validation-table-body",
    "candidate-list",
    "profile-title",
    "profile-list",
    "candidate-title",
    "candidate-description",
    "simulation-target-label",
    "issue-tab-count",
    "student-search",
    "achievement-filter",
    "achievement-filter-i",
    "grade-filter",
    "student-table-body",
    "download-html",
    "download-excel",
    "download-csv",
    "toast",
  ].map((id) => [id, document.getElementById(id)]),
);

createIcons({ icons });
bindEvents();
updateWeightIndicators();

function bindEvents() {
  els["file-input"].addEventListener("change", (event) => handleFiles(event.target.files));
  els["drop-zone"].addEventListener("dragover", (event) => {
    event.preventDefault();
    els["drop-zone"].classList.add("dragging");
  });
  els["drop-zone"].addEventListener("dragleave", () =>
    els["drop-zone"].classList.remove("dragging"),
  );
  els["drop-zone"].addEventListener("drop", (event) => {
    event.preventDefault();
    els["drop-zone"].classList.remove("dragging");
    handleFiles(event.dataTransfer.files);
  });

  document.querySelectorAll("[data-scheme]").forEach((button) => {
    button.addEventListener("click", () => setAchievementScheme(button.dataset.scheme, true));
  });
  document.querySelectorAll("[data-adjustment-target]").forEach((button) => {
    button.addEventListener("click", () =>
      setAdjustmentTarget(button.dataset.adjustmentTarget),
    );
  });
  document.querySelectorAll("[data-mode]").forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => setTab(button.dataset.tab));
  });
  [
    els["exam1-weight"],
    els["exam2-weight"],
    els["performance-weight"],
  ].forEach((input) => input.addEventListener("input", updateWeightIndicators));

  els["performance-settings"].addEventListener("input", updatePerformanceWeightSum);
  els["target-a"].addEventListener("input", () => {
    els["target-a-range"].value = els["target-a"].value;
  });
  els["target-a-range"].addEventListener("input", () => {
    els["target-a"].value = els["target-a-range"].value;
  });
  els["calculate-button"].addEventListener("click", runAnalysis);
  els["reset-button"].addEventListener("click", resetAll);
  els["student-search"].addEventListener("input", renderStudentTable);
  els["achievement-filter"].addEventListener("change", () => {
    if (els["achievement-filter"].value) els["grade-filter"].value = "";
    renderStudentTable();
  });
  els["grade-filter"].addEventListener("change", () => {
    if (els["grade-filter"].value) els["achievement-filter"].value = "";
    renderStudentTable();
  });
  els["download-excel"].addEventListener("click", downloadExcel);
  els["download-csv"].addEventListener("click", downloadSummaryCsv);
  els["download-html"].addEventListener("click", downloadReportHtml);
}

async function handleFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  els["action-message"].textContent = "파일 내용을 확인하고 있습니다...";
  els["calculate-button"].disabled = true;

  for (const file of files) {
    try {
      const parsed = await parseUploadedFile(file);
      state.files.push(parsed);
    } catch (error) {
      state.files.push({
        id: crypto.randomUUID(),
        file,
        name: file.name,
        rows: [],
        role: "ignore",
        parsed: null,
        error: error.message,
      });
    }
  }

  normalizeCutoffRoles();
  const finalCutoffFile = state.files.find(
    (item) => item.role === "finalCutoff" && !item.error,
  );
  if (finalCutoffFile) applyFinalCutoffSettings(finalCutoffFile);
  if (
    state.files.some(
      (item) =>
        item.parsed?.I !== undefined ||
        item.parsed?.finalCutoffs?.I !== undefined,
    )
  ) {
    setAchievementScheme("six", !finalCutoffFile);
  }
  renderFileList();
  renderPerformanceSettings();
  els["file-input"].value = "";
  els["calculate-button"].disabled = false;
  els["action-message"].textContent = "파일 역할과 반영비율을 확인한 뒤 분석을 시작하세요.";
}

function normalizeCutoffRoles() {
  const cutoffs = state.files.filter(
    (file) => file.role === "cutoff1" || file.role === "cutoff2",
  );
  if (cutoffs.length >= 2 && !cutoffs.some((file) => file.role === "cutoff2")) {
    cutoffs[1].role = "cutoff2";
  }
  if (cutoffs.length >= 2) {
    cutoffs[0].role = "cutoff1";
    cutoffs[1].role = "cutoff2";
  }
}

function applyFinalCutoffSettings(file) {
  const parsed = file?.parsed;
  if (!parsed) return;

  if (parsed.weights) {
    els["exam1-weight"].value = parsed.weights.exam1;
    els["exam2-weight"].value = parsed.weights.exam2;
    els["performance-weight"].value = parsed.weights.performance;
    updateWeightIndicators();
  }
  if (parsed.performanceCutoffs) {
    ["A", "B", "C", "D", "I"].forEach((level) => {
      const value = parsed.performanceCutoffs[level];
      const input = els[`perf-cutoff-${level.toLowerCase()}`];
      if (input && Number.isFinite(value)) input.value = roundTo(value, 2);
    });
  }
  if (parsed.finalCutoffs?.I !== undefined) {
    setAchievementScheme("six", false);
  }
}

function renderFileList() {
  els["file-count"].textContent = `${state.files.length}개`;
  if (!state.files.length) {
    els["file-list"].className = "file-list empty-state";
    els["file-list"].textContent = "아직 선택한 파일이 없습니다.";
    return;
  }

  els["file-list"].className = "file-list";
  els["file-list"].innerHTML = state.files
    .map(
      (item) => `
        <div class="file-item ${item.error ? "has-error" : ""}" data-file-id="${item.id}">
          <div class="file-icon"><i data-lucide="${item.error ? "circle-alert" : "file-spreadsheet"}"></i></div>
          <div class="file-info">
            <strong title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</strong>
            ${
              item.error
                ? `<span class="file-error">${escapeHtml(item.error)}</span>`
                : `<select aria-label="${escapeHtml(item.name)} 역할">
                    ${Object.entries(FILE_ROLES)
                      .map(
                        ([value, label]) =>
                          `<option value="${value}" ${item.role === value ? "selected" : ""}>${label}</option>`,
                      )
                      .join("")}
                  </select>`
            }
          </div>
          <button class="icon-button remove-file" type="button" title="파일 제거" aria-label="파일 제거">
            <i data-lucide="x"></i>
          </button>
        </div>`,
    )
    .join("");

  els["file-list"].querySelectorAll(".file-item").forEach((row) => {
    const id = row.dataset.fileId;
    row.querySelector("select")?.addEventListener("change", (event) => {
      const index = state.files.findIndex((file) => file.id === id);
      try {
        state.files[index] = reparseForRole(state.files[index], event.target.value);
        state.files[index].error = null;
        if (event.target.value === "finalCutoff") {
          applyFinalCutoffSettings(state.files[index]);
        }
      } catch (error) {
        state.files[index].error = error.message;
      }
      renderFileList();
      renderPerformanceSettings();
    });
    row.querySelector(".remove-file").addEventListener("click", () => {
      state.files = state.files.filter((file) => file.id !== id);
      renderFileList();
      renderPerformanceSettings();
    });
  });
  createIcons({ icons });
}

function renderPerformanceSettings() {
  const files = state.files.filter((file) => file.role === "performance" && !file.error);
  if (!files.length) {
    els["performance-settings"].innerHTML =
      '<p class="muted-message">수행평가 파일이 인식되면 활동별 비율을 설정할 수 있습니다.</p>';
    els["performance-weight-sum"].textContent = "파일을 올려주세요";
    els["performance-weight-sum"].className = "sum-indicator neutral";
    return;
  }

  const defaultWeight = roundTo(100 / files.length, 2);
  files.forEach((file, index) => {
    if (!Number.isFinite(file.performanceWeight)) {
      file.performanceWeight =
        index === files.length - 1
          ? roundTo(100 - defaultWeight * (files.length - 1), 2)
          : defaultWeight;
    }
  });

  els["performance-settings"].innerHTML = files
    .map(
      (file, index) => `
        <label class="performance-row">
          <span title="${escapeHtml(file.name)}">수행 ${index + 1}</span>
          <span class="input-suffix compact">
            <input type="number" min="0" max="100" step="0.1" value="${file.performanceWeight}" data-performance-id="${file.id}" />
            <b>%</b>
          </span>
        </label>`,
    )
    .join("");
  updatePerformanceWeightSum();
}

function updatePerformanceWeightSum() {
  const inputs = [...els["performance-settings"].querySelectorAll("input")];
  inputs.forEach((input) => {
    const file = state.files.find((item) => item.id === input.dataset.performanceId);
    if (file) file.performanceWeight = numberValue(input);
  });
  const sum = roundTo(inputs.reduce((total, input) => total + numberValue(input), 0), 2);
  els["performance-weight-sum"].textContent = inputs.length ? `합계 ${sum}%` : "파일을 올려주세요";
  els["performance-weight-sum"].className =
    inputs.length && Math.abs(sum - 100) < 0.001
      ? "sum-indicator valid"
      : inputs.length
        ? "sum-indicator invalid"
        : "sum-indicator neutral";
}

function updateWeightIndicators() {
  const sum =
    numberValue(els["exam1-weight"]) +
    numberValue(els["exam2-weight"]) +
    numberValue(els["performance-weight"]);
  els["term-weight-sum"].textContent = `합계 ${sum}%`;
  els["term-weight-sum"].className =
    Math.abs(sum - 100) < 0.001 ? "sum-indicator valid" : "sum-indicator invalid";
}

function setAchievementScheme(scheme, applyDefaults = false) {
  if (applyDefaults) {
    const current = [
      numberValue(els["exam1-weight"]),
      numberValue(els["exam2-weight"]),
      numberValue(els["performance-weight"]),
    ];
    const isSecondGradeDefault = current.join(",") === "35,35,30";
    const isFirstGradeDefault = current.join(",") === "30,30,40";
    if (scheme === "six" && isSecondGradeDefault) {
      els["exam1-weight"].value = "30";
      els["exam2-weight"].value = "30";
      els["performance-weight"].value = "40";
      updateWeightIndicators();
    } else if (scheme === "five" && isFirstGradeDefault) {
      els["exam1-weight"].value = "35";
      els["exam2-weight"].value = "35";
      els["performance-weight"].value = "30";
      updateWeightIndicators();
    }
  }
  state.achievementScheme = scheme;
  const isSix = scheme === "six";
  document.querySelectorAll("[data-scheme]").forEach((button) => {
    button.classList.toggle("active", button.dataset.scheme === scheme);
  });
  els["perf-cutoff-i-row"].classList.toggle("hidden", !isSix);
  els["perf-cutoff-i-row"].parentElement.classList.toggle("six-level", isSix);
  els["target-a-group"].classList.remove("hidden");
  els["i-goal-info"].classList.toggle("hidden", !isSix);
  els["achievement-filter-i"].classList.toggle("hidden", !isSix);
  els["achievement-filter-i"].disabled = !isSix;
  if (!isSix && els["achievement-filter"].value === "I") {
    els["achievement-filter"].value = "";
  }
  if (state.result) renderStudentTable();
}
function setAdjustmentTarget(target) {
  state.adjustmentTarget = target;
  document.querySelectorAll("[data-adjustment-target]").forEach((button) => {
    button.classList.toggle("active", button.dataset.adjustmentTarget === target);
  });
}
function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll("[data-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === mode);
  });
  els["simulation-option"].classList.toggle("hidden", mode !== "simulation");
  els["adjustment-target-group"].classList.toggle("hidden", mode !== "simulation");
}

function setTab(tab) {
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === tab);
  });
  document.querySelectorAll("[data-panel]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.panel === tab);
  });
}

function validateConfiguration() {
  const roleFiles = (role) => state.files.filter((file) => file.role === role && !file.error);
  const errors = [];
  const finalFiles = roleFiles("finalCutoff");
  const finalData = finalFiles[0]?.parsed;
  const cutoff1Files = roleFiles("cutoff1");
  const cutoff2Files = roleFiles("cutoff2");
  const exam1Cutoffs = cutoff1Files[0]?.parsed || finalData?.exam1Cutoffs;
  const exam2Cutoffs = cutoff2Files[0]?.parsed || finalData?.exam2Cutoffs;
  const directFinalCutoffs = finalData?.finalCutoffs;

  if (roleFiles("exam1").length !== 1) errors.push("1회고사 점수 파일을 1개 지정하세요.");
  if (state.mode === "final" && roleFiles("exam2").length !== 1) {
    errors.push("최종 계산에는 2회고사 점수 파일이 1개 필요합니다.");
  }
  if (!roleFiles("performance").length) errors.push("수행평가 점수 파일을 1개 이상 지정하세요.");
  if (finalFiles.length > 1) errors.push("학기말 최종 분할점수 파일은 최대 1개만 지정하세요.");
  if (cutoff1Files.length > 1) errors.push("1회고사 분할점수 파일은 최대 1개만 지정하세요.");
  if (cutoff2Files.length > 1) errors.push("2회고사 분할점수 파일은 최대 1개만 지정하세요.");

  if (state.mode === "simulation" && !exam1Cutoffs) {
    errors.push("예상 시뮬레이션에는 1회고사 분할점수가 필요합니다.");
  }
  if (state.mode === "final" && !directFinalCutoffs && !exam1Cutoffs) {
    errors.push("1회고사 분할점수 또는 학기말 최종 분할점수 파일이 필요합니다.");
  }
  if (state.mode === "final" && !directFinalCutoffs && !exam2Cutoffs) {
    errors.push("2회고사 분할점수 또는 학기말 최종 분할점수 파일이 필요합니다.");
  }
  if (
    state.achievementScheme === "six" &&
    state.mode === "simulation" &&
    exam1Cutoffs?.I === undefined
  ) {
    errors.push("1학년 시뮬레이션에는 1회 E/미도달 분할점수가 필요합니다.");
  }
  if (
    state.achievementScheme === "six" &&
    state.mode === "final" &&
    directFinalCutoffs?.I === undefined &&
    exam2Cutoffs?.I === undefined
  ) {
    errors.push("1학년 최종 계산에는 E/미도달 분할점수가 필요합니다.");
  }
  if (
    state.mode === "simulation" &&
    roleFiles("exam2").length === 0 &&
    !els["assume-exam2"].checked
  ) {
    errors.push("2회고사 파일이 없으면 1회와 같게 가정 옵션을 선택하세요.");
  }
  if (state.files.some((file) => file.error)) {
    errors.push("읽기 오류가 있는 파일을 제거하거나 역할을 확인하세요.");
  }

  const termSum =
    numberValue(els["exam1-weight"]) +
    numberValue(els["exam2-weight"]) +
    numberValue(els["performance-weight"]);
  if (Math.abs(termSum - 100) > 0.001) errors.push("학기말 반영비율 합계를 100%로 맞추세요.");

  const performanceFiles = roleFiles("performance");
  const performanceSum = performanceFiles.reduce(
    (sum, file) => sum + Number(file.performanceWeight || 0),
    0,
  );
  if (Math.abs(performanceSum - 100) > 0.001) {
    errors.push("수행평가 내부비율 합계를 100%로 맞추세요.");
  }
  return errors;
}

function runAnalysis() {
  const errors = validateConfiguration();
  if (errors.length) {
    showToast(errors[0], "error");
    els["action-message"].textContent = errors[0];
    return;
  }

  try {
    const assumeExam2 =
      state.mode === "simulation" && els["assume-exam2"].checked;
    const { students, issues, performanceFiles } = buildStudentDataset(
      state.files,
      assumeExam2,
    );
    const finalCutoffFile = state.files.find((file) => file.role === "finalCutoff");
    const finalCutoffData = finalCutoffFile?.parsed;
    const cutoff1 =
      state.files.find((file) => file.role === "cutoff1")?.parsed ||
      finalCutoffData?.exam1Cutoffs;
    const cutoff2 =
      state.files.find((file) => file.role === "cutoff2")?.parsed ||
      finalCutoffData?.exam2Cutoffs ||
      { ...cutoff1 };
    const performanceCutoffs = {
      A: numberValue(els["perf-cutoff-a"]),
      B: numberValue(els["perf-cutoff-b"]),
      C: numberValue(els["perf-cutoff-c"]),
      D: numberValue(els["perf-cutoff-d"]),
      I: numberValue(els["perf-cutoff-i"]),
    };

    const settings = {
      exam1Cutoffs: cutoff1,
      exam2Cutoffs: cutoff2,
      performanceCutoffs,
      achievementScheme: state.achievementScheme,
      weights: {
        exam1: numberValue(els["exam1-weight"]),
        exam2: numberValue(els["exam2-weight"]),
        performance: numberValue(els["performance-weight"]),
      },
      performanceWeights: performanceFiles.map((file) => file.performanceWeight),
      assumeExam2FromExam1: assumeExam2,
      finalCutoffs:
        state.mode === "final" ? finalCutoffData?.finalCutoffs || null : null,
    };

    state.settings = settings;
    state.result = calculateStudents(students, settings);
    state.issues = enrichIssues(issues, state.result.students);
    const adjustsPerformance = state.adjustmentTarget === "performance";
    const simulationSettings = { ...settings, finalCutoffs: null };
    const canSimulateCutoffs = Boolean(cutoff1 && cutoff2);
    state.simulationCandidates = canSimulateCutoffs
      ? state.achievementScheme === "six"
        ? adjustsPerformance
          ? simulatePerformanceICutoff(students, simulationSettings)
          : simulateExam2ICutoff(students, simulationSettings)
        : adjustsPerformance
          ? simulatePerformanceACutoff(
              students,
              simulationSettings,
              numberValue(els["target-a"]),
            )
          : simulateExam2ACutoff(
              students,
              simulationSettings,
              numberValue(els["target-a"]),
            )
      : [];
    state.cutoffProfiles = canSimulateCutoffs
      ? buildCutoffProfiles(
          students,
          simulationSettings,
          numberValue(els["target-a"]),
          state.adjustmentTarget,
        )
      : [];
    renderResults();
    els["action-message"].textContent = `${state.result.denominator}명 기준 분석이 완료되었습니다.`;
    showToast("분석이 완료되었습니다.", "success");
  } catch (error) {
    console.error(error);
    showToast(`계산 중 오류: ${error.message}`, "error");
  }
}

function enrichIssues(issues, students) {
  const scoreIssues = students
    .filter((student) => student.status !== "정상")
    .map((student) => ({
      type: student.excluded ? "학적 변동" : "점수 상태",
      classNumber: student.classNumber,
      name: student.name,
      detail: student.status,
      handling: student.excluded ? "분모 제외" : "분모 포함",
    }));
  const unique = new Map();
  [...issues, ...scoreIssues].forEach((issue) => {
    unique.set(
      `${issue.type}|${issue.classNumber}|${issue.name}|${issue.detail}`,
      issue,
    );
  });
  return [...unique.values()];
}

function renderResults() {
  els["result-empty"].classList.add("hidden");
  els["result-content"].classList.remove("hidden");
  renderMetrics();
  renderDistribution(
    els["achievement-chart"],
    state.result.achievementDistribution,
    "achievement",
  );
  renderDistribution(els["grade-chart"], state.result.gradeDistribution, "grade");
  renderCutoffs();
  renderValidation();
  renderCandidates();
  renderCutoffProfiles();
  renderStudentTable();
  createIcons({ icons });
}

function renderMetrics() {
  const result = state.result;
  const isSix = state.achievementScheme === "six";
  const total = result.students.length;
  const excluded = result.students.filter((student) => student.excluded).length;
  const focus = isSix ? result.achievementDistribution.I : result.achievementDistribution.A;
  const pending = result.achievementDistribution["확인필요"];
  const metrics = [
    { label: "2회 기준 명단", value: `${total}명`, meta: "업로드 명단" },
    { label: "비율 산출 인원", value: `${result.denominator}명`, meta: `전출·자퇴 ${excluded}명 제외` },
    isSix
      ? {
          label: "I 미도달",
          value: `${focus.count}명`,
          meta: focus.count === 0 ? "미도달 없음" : `${focus.percent}% · 확인 필요`,
          tone: focus.count === 0 ? "success" : "danger",
        }
      : { label: "A 성취도", value: `${focus.percent}%`, meta: `${focus.count}명` },
    { label: "확인필요", value: `${pending.count}명`, meta: `${pending.percent}% · 분모 포함` },
  ];
  els["metric-grid"].innerHTML = metrics
    .map(
      (metric) => `
        <article class="metric ${metric.tone || ""}">
          <span>${metric.label}</span>
          <strong>${metric.value}</strong>
          <small>${metric.meta}</small>
        </article>`,
    )
    .join("");
  els["achievement-denominator"].textContent = `산출 인원 ${result.denominator}명`;
}
function renderDistribution(container, distribution, type) {
  const entries = Object.entries(distribution);
  const maximum = Math.max(...entries.map(([, item]) => item.percent), 1);
  container.innerHTML = entries
    .map(([label, item]) => {
      const displayLabel = type === "grade" && label !== "확인필요" ? `${label}등급` : label;
      return `
        <button class="chart-row" type="button" data-filter="${label}">
          <span class="chart-label badge ${type}-${label}">${displayLabel}</span>
          <span class="bar-track">
            <span class="bar-fill ${type}-${label}" style="width:${(item.percent / maximum) * 100}%"></span>
          </span>
          <strong>${item.count}명</strong>
          <span>${item.percent}%</span>
        </button>`;
    })
    .join("");

  container.querySelectorAll("[data-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      if (type === "achievement") {
        els["achievement-filter"].value = button.dataset.filter;
        els["grade-filter"].value = "";
      } else {
        els["grade-filter"].value = button.dataset.filter;
        els["achievement-filter"].value = "";
      }
      setTab("students");
      renderStudentTable();
    });
  });
}

function renderCutoffs() {
  const usesDirectFinalCutoffs = Boolean(state.settings?.finalCutoffs);
  els["cutoff-source-label"].textContent = usesDirectFinalCutoffs
    ? "제공된 학기말 최종 분할점수 적용"
    : "가중 기준을 정수 반올림해 판정";
  const levels = state.achievementScheme === "six" ? ["A", "B", "C", "D", "I"] : ["A", "B", "C", "D"];
  els["cutoff-result-grid"].classList.toggle("six-level", state.achievementScheme === "six");
  els["cutoff-result-grid"].innerHTML = levels
    .map((level) => {
      const cutoff = state.result.weightedCutoffs[level];
      const label = level === "I" ? "E/I" : level;
      return `
        <div class="cutoff-result">
          <span class="badge achievement-${level}">${label}</span>
          <div><strong>${cutoff.judgment}점</strong><small>${usesDirectFinalCutoffs ? "제공값" : "가중값"} ${cutoff.raw.toFixed(2)}</small></div>
        </div>`;
    })
    .join("");
}
function renderValidation() {
  const result = state.result;
  const metrics = [
    ["기준 명단", result.students.length],
    ["전출·자퇴", result.students.filter((student) => student.excluded).length],
    ["산출 인원", result.denominator],
    ["정상 계산", result.students.filter((student) => student.status === "정상").length],
    ["확인필요", result.achievementDistribution["확인필요"].count],
    ["점검 항목", state.issues.length],
  ];
  els["validation-metrics"].innerHTML = metrics
    .map(([label, value]) => `<div><span>${label}</span><strong>${value}명</strong></div>`)
    .join("");
  els["issue-tab-count"].textContent = state.issues.length ? state.issues.length : "";
  els["validation-table-body"].innerHTML = state.issues.length
    ? state.issues
        .map(
          (issue) => `
            <tr>
              <td>${escapeHtml(issue.type)}</td>
              <td>${escapeHtml(issue.classNumber)}</td>
              <td>${escapeHtml(issue.name)}</td>
              <td>${escapeHtml(issue.detail)}</td>
              <td><span class="status-chip">${escapeHtml(issue.handling)}</span></td>
            </tr>`,
        )
        .join("")
    : '<tr><td colspan="5" class="table-empty">점검할 자료 불일치가 없습니다.</td></tr>';
}

function renderCandidates() {
  const isSix = state.achievementScheme === "six";
  const targetLabel =
    state.adjustmentTarget === "performance" ? "수행평가" : "2회고사";
  const shortTarget = state.adjustmentTarget === "performance" ? "수행" : "2회";
  if (isSix) {
    els["candidate-title"].textContent = `${targetLabel} E/I 분할점수 후보`;
    els["simulation-target-label"].textContent = "목표 I 0명";
    els["candidate-description"].textContent =
      `다른 조건은 그대로 두고 ${targetLabel} E/I 기준만 바꿨을 때 I 학생이 가장 적어지는 후보입니다.`;
    els["candidate-list"].innerHTML = state.simulationCandidates.length
      ? state.simulationCandidates
          .map(
            (candidate, index) => `
              <article class="candidate ${candidate.count === 0 && index === 0 ? "best" : ""}">
                <div>
                  <span>${candidate.count === 0 ? "I 0명 가능 기준" : "미도달 최소 후보"}</span>
                  <strong>${shortTarget} E/I 기준 ${candidate.cutoff.toFixed(1)}점</strong>
                </div>
                <div class="candidate-stats">
                  <span><b>${candidate.count}명</b> 예상 I</span>
                  <span><b>${candidate.percent}%</b> 미도달 비율</span>
                  <span class="${candidate.count === 0 ? "exact" : ""}">
                    <b>${candidate.finalBoundary}점</b> 최종 E/I 기준
                  </span>
                </div>
              </article>`,
          )
          .join("")
      : '<p class="muted-message">I 기준 후보를 계산할 수 없습니다.</p>';
    return;
  }

  const target = numberValue(els["target-a"]);
  els["candidate-title"].textContent = `${targetLabel} A 분할점수 후보`;
  els["simulation-target-label"].textContent = `목표 A ${target}%`;
  els["candidate-description"].textContent =
    `다른 조건은 그대로 두고 ${targetLabel} A 기준만 바꿨을 때 목표 비율에 가까운 후보입니다.`;
  els["candidate-list"].innerHTML = state.simulationCandidates.length
    ? state.simulationCandidates
        .map(
          (candidate, index) => `
            <article class="candidate ${index === 0 ? "best" : ""}">
              <div>
                <span>${index === 0 ? "가장 가까운 후보" : "대안 후보"}</span>
                <strong>${shortTarget} A 기준 ${candidate.cutoff.toFixed(1)}점</strong>
              </div>
              <div class="candidate-stats">
                <span><b>${candidate.count}명</b> 예상 A</span>
                <span><b>${candidate.percent}%</b> 예상 비율</span>
                <span class="${candidate.difference === 0 ? "exact" : ""}">
                  <b>${formatDifference(candidate.difference)}%</b> 목표 차이
                </span>
              </div>
            </article>`,
        )
        .join("")
    : '<p class="muted-message">추천 후보를 계산할 수 없습니다.</p>';
}
function renderCutoffProfiles() {
  const isSix = state.achievementScheme === "six";
  const targetLabel =
    state.adjustmentTarget === "performance" ? "수행평가" : "2회고사";
  els["profile-title"].textContent = `${targetLabel} 전체 성취도 분할점수 후보`;

  const boundaryLevels = isSix
    ? [
        ["A/B", "A"],
        ["B/C", "B"],
        ["C/D", "C"],
        ["D/E", "D"],
        ["E/I", "I"],
      ]
    : [
        ["A/B", "A"],
        ["B/C", "B"],
        ["C/D", "C"],
        ["D/E", "D"],
      ];
  const distributionLevels = isSix
    ? ["A", "B", "C", "D", "E", "I"]
    : ["A", "B", "C", "D", "E"];

  els["profile-list"].innerHTML = state.cutoffProfiles.length
    ? state.cutoffProfiles
        .map(
          (profile, index) => `
            <article class="cutoff-profile ${index === 0 ? "best" : ""}">
              <div class="profile-summary">
                <div>
                  <span>${index === 0 ? "추천 후보" : `대안 ${index + 1}`}</span>
                  <strong>간격 ${profile.gaps.join(" · ")}점</strong>
                </div>
                <p>A ${profile.aCount}명 · ${profile.aPercent}%${
                  isSix ? ` · I ${profile.iCount}명 · ${profile.iPercent}%` : ""
                }</p>
              </div>
              <div class="profile-cutoffs">
                ${boundaryLevels
                  .map(
                    ([label, key]) => `
                      <div>
                        <span>${label}</span>
                        <strong>${profile.cutoffs[key].toFixed(1)}</strong>
                      </div>`,
                  )
                  .join("")}
              </div>
              <div class="profile-distribution">
                ${distributionLevels
                  .map((level) => {
                    const item = profile.distribution[level];
                    return `<span><b class="badge achievement-${level}">${level}</b>${item.count}명 · ${item.percent}%</span>`;
                  })
                  .join("")}
              </div>
            </article>`,
        )
        .join("")
    : '<p class="muted-message">유효한 전체 분할점수 후보를 찾지 못했습니다.</p>';
}
function renderStudentTable() {
  if (!state.result) return;
  const query = els["student-search"].value.trim().toLowerCase();
  const achievement = els["achievement-filter"].value;
  const grade = els["grade-filter"].value;
  const students = state.result.students.filter((student) => {
    const matchesQuery =
      !query ||
      student.name.toLowerCase().includes(query) ||
      String(student.classNumber).toLowerCase().includes(query);
    const matchesAchievement = !achievement || student.achievement === achievement;
    const matchesGrade = !grade || student.grade === grade;
    return matchesQuery && matchesAchievement && matchesGrade;
  });

  els["student-table-body"].innerHTML = students.length
    ? students
        .map(
          (student) => `
            <tr class="${student.excluded ? "excluded-row" : ""}">
              <td>${student.rank ?? "-"}</td>
              <td>${escapeHtml(student.classNumber)}</td>
              <td><strong>${escapeHtml(student.name)}</strong></td>
              <td>${formatScore(student.exam1Score)}</td>
              <td>${formatScore(student.exam2Score)}</td>
              <td>${formatScore(student.performanceScore)}</td>
              <td><strong>${formatScore(student.finalScore)}</strong></td>
              <td>${student.judgmentScore ?? "-"}</td>
              <td><span class="badge achievement-${student.achievement}">${student.achievement}</span></td>
              <td><span class="badge grade-${student.grade}">${student.grade === "확인필요" || student.grade === "제외" ? student.grade : `${student.grade}등급`}</span></td>
              <td><span class="student-status" title="${escapeHtml(student.status)}">${escapeHtml(student.status)}</span></td>
            </tr>`,
        )
        .join("")
    : '<tr><td colspan="11" class="table-empty">조건에 맞는 학생이 없습니다.</td></tr>';
}

function downloadExcel() {
  if (!state.result) return;
  const rows = state.result.students.map((student) => ({
    순위: student.rank ?? "",
    "반/번호": student.classNumber,
    성명: student.name,
    "1회": student.exam1Score ?? "",
    "2회": student.exam2Score ?? "",
    수행최종: student.performanceScore ?? "",
    최종점수: student.finalScore ?? "",
    판정점수: student.judgmentScore ?? "",
    성취도: student.achievement,
    등급:
      Number.isFinite(Number(student.grade)) ? `${student.grade}등급` : student.grade,
    상태: student.status,
  }));
  const summary = Object.entries(state.result.achievementDistribution).map(
    ([achievement, item]) => ({
      성취도: achievement,
      인원: item.count,
      백분율: item.percent,
      분모: state.result.denominator,
    }),
  );
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "학생별 결과");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summary), "성취도 요약");
  XLSX.writeFile(workbook, `성취도_분석결과_${dateStamp()}.xlsx`);
}

function downloadSummaryCsv() {
  if (!state.result) return;
  const rows = [
    ["성취도", "인원", "백분율", "산출 인원"],
    ...Object.entries(state.result.achievementDistribution).map(([label, item]) => [
      label,
      item.count,
      item.percent,
      state.result.denominator,
    ]),
  ];
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  downloadBlob(
    new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
    `성취도_분포_${dateStamp()}.csv`,
  );
}

function downloadReportHtml() {
  if (!state.result) return;
  const achievementRows = Object.entries(state.result.achievementDistribution)
    .map(
      ([label, item]) =>
        `<tr><td>${label}</td><td>${item.count}명</td><td>${item.percent}%</td></tr>`,
    )
    .join("");
  const studentRows = state.result.students
    .map(
      (student) => `<tr>
        <td>${student.rank ?? "-"}</td><td>${escapeHtml(student.classNumber)}</td>
        <td>${escapeHtml(student.name)}</td><td>${formatScore(student.finalScore)}</td>
        <td>${student.judgmentScore ?? "-"}</td><td>${student.achievement}</td>
        <td>${student.grade}</td><td>${escapeHtml(student.status)}</td>
      </tr>`,
    )
    .join("");
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>성취도 분석결과</title>
    <style>body{font-family:Arial,"Malgun Gothic",sans-serif;color:#17211b;margin:32px}h1{font-size:24px}p{color:#58635c}table{width:100%;border-collapse:collapse;margin:16px 0 32px}th,td{border-bottom:1px solid #d9dedb;padding:9px;text-align:left;font-size:13px}th{background:#f2f5f3}.summary{max-width:520px}</style>
    </head><body><h1>성취도 분석결과</h1><p>산출 인원 ${state.result.denominator}명 · 생성일 ${new Date().toLocaleString("ko-KR")}</p>
    <h2>성취도 분포</h2><table class="summary"><thead><tr><th>성취도</th><th>인원</th><th>백분율</th></tr></thead><tbody>${achievementRows}</tbody></table>
    <h2>학생별 결과</h2><table><thead><tr><th>순위</th><th>반/번호</th><th>성명</th><th>최종점수</th><th>판정점수</th><th>성취도</th><th>등급</th><th>상태</th></tr></thead><tbody>${studentRows}</tbody></table></body></html>`;
  downloadBlob(
    new Blob([html], { type: "text/html;charset=utf-8" }),
    `성취도_분석결과_${dateStamp()}.html`,
  );
}

function resetAll() {
  state.files = [];
  state.result = null;
  state.issues = [];
  state.settings = null;
  state.simulationCandidates = [];
  state.cutoffProfiles = [];
  setAdjustmentTarget("exam2");
  setAchievementScheme("five", true);
  renderFileList();
  renderPerformanceSettings();
  els["result-empty"].classList.remove("hidden");
  els["result-content"].classList.add("hidden");
  els["student-search"].value = "";
  els["achievement-filter"].value = "";
  els["grade-filter"].value = "";
  els["action-message"].textContent = "필요한 파일을 선택한 뒤 계산을 시작하세요.";
  showToast("메모리의 자료를 모두 지웠습니다.", "success");
}

function showToast(message, type = "success") {
  els["toast"].textContent = message;
  els["toast"].className = `toast visible ${type}`;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    els["toast"].classList.remove("visible");
  }, 3200);
}

function numberValue(input) {
  const value = Number(input.value);
  return Number.isFinite(value) ? value : 0;
}

function formatScore(value) {
  return Number.isFinite(value) ? value.toFixed(2) : "-";
}

function formatDifference(value) {
  if (value > 0) return `+${value.toFixed(1)}`;
  return value.toFixed(1);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function dateStamp() {
  const date = new Date();
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

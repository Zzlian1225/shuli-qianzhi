const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function finite(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function validDate(value) {
  return DATE_PATTERN.test(String(value || ""));
}

function dateAt(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function dateString(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(value, count) {
  const date = dateAt(value);
  date.setUTCDate(date.getUTCDate() + count);
  return dateString(date);
}

function dateRange(start, end) {
  if (!validDate(start) || !validDate(end) || start > end) throw new TypeError("A valid inclusive date range is required.");
  const result = [];
  for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) result.push(cursor);
  return result;
}

function localDay(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(finite(timestamp));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function sessionDay(session, fallbackTimeZone) {
  return validDate(session?.localDay)
    ? session.localDay
    : localDay(session?.endedAt, session?.timeZone || fallbackTimeZone || "UTC");
}

function isVisibleFocus(session) {
  return session && session.phase === "focus" && !session.deletedAt;
}

function isEffective(session) {
  return isVisibleFocus(session)
    && session.reason === "completed"
    && session.valid !== false
    && finite(session.effectiveMs) >= 60_000;
}

function minutes(milliseconds) {
  return Math.round((Math.max(0, finite(milliseconds)) / 60_000) * 10) / 10;
}

function formatDayLabel(date) {
  const [, month, day] = date.split("-").map(Number);
  return `${Number(date.slice(0, 4))}年${month}月${day}日`;
}

export function heatLevel(value) {
  const valueMinutes = Math.max(0, finite(value));
  if (valueMinutes <= 0) return 0;
  if (valueMinutes < 25) return 1;
  if (valueMinutes < 60) return 2;
  if (valueMinutes < 120) return 3;
  if (valueMinutes < 240) return 4;
  return 5;
}

export function buildDailyBuckets(sessions = [], {
  start,
  end,
  timeZone = "UTC",
  performance = null,
  now = () => globalThis.performance?.now?.() || Date.now(),
} = {}) {
  const startedAt = finite(now());
  const byDate = new Map(dateRange(start, end).map((date) => [date, {
    date,
    effectiveMs: 0,
    completedSessions: 0,
    interruptedSessions: 0,
    abandonedSessions: 0,
    manualSessions: 0,
  }]));

  for (const session of sessions) {
    if (!isVisibleFocus(session)) continue;
    const day = sessionDay(session, timeZone);
    const bucket = byDate.get(day);
    if (!bucket) continue;
    if (isEffective(session)) {
      bucket.effectiveMs += Math.max(0, finite(session.effectiveMs));
      bucket.completedSessions += 1;
      if (session.source === "manual") bucket.manualSessions += 1;
    } else if (session.reason === "interrupted") {
      bucket.interruptedSessions += 1;
    } else if (session.reason === "abandoned") {
      bucket.abandonedSessions += 1;
    }
  }

  const result = [...byDate.values()].map((bucket) => {
    const effectiveMinutes = minutes(bucket.effectiveMs);
    const manual = bucket.manualSessions ? `，其中 ${bucket.manualSessions} 次手动补记` : "";
    return Object.freeze({
      date: bucket.date,
      effectiveMinutes,
      completedSessions: bucket.completedSessions,
      interruptedSessions: bucket.interruptedSessions,
      abandonedSessions: bucket.abandonedSessions,
      manualSessions: bucket.manualSessions,
      level: heatLevel(effectiveMinutes),
      label: `${formatDayLabel(bucket.date)}，${effectiveMinutes} 分钟，${bucket.completedSessions} 次有效专注${manual}`,
    });
  });
  performance?.record?.("focusHeatmap", Math.max(0, finite(now()) - startedAt));
  return Object.freeze(result);
}

function consecutiveStreaks(days) {
  const sorted = [...new Set(days.filter(validDate))].sort();
  let longest = 0;
  let run = 0;
  let previous = "";
  for (const day of sorted) {
    run = previous && addDays(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  return { sorted, longest };
}

function currentStreak(sorted, currentDate) {
  if (!sorted.includes(currentDate)) return 0;
  const days = new Set(sorted);
  let count = 0;
  for (let cursor = currentDate; days.has(cursor); cursor = addDays(cursor, -1)) count += 1;
  return count;
}

function weekStart(date, weekStartsOn) {
  const current = dateAt(date);
  const day = current.getUTCDay();
  const offset = (day - weekStartsOn + 7) % 7;
  current.setUTCDate(current.getUTCDate() - offset);
  return dateString(current);
}

function sumEffective(records, start, end) {
  return minutes(records.reduce((total, session) => {
    const day = sessionDay(session, "UTC");
    return total + (isEffective(session) && day >= start && day <= end ? finite(session.effectiveMs) : 0);
  }, 0));
}

export function buildFocusSummary(sessions = [], tasks = [], {
  currentDate,
  timeZone = "UTC",
  weekStartsOn = 1,
  performance = null,
  now = () => globalThis.performance?.now?.() || Date.now(),
} = {}) {
  if (!validDate(currentDate)) throw new TypeError("currentDate must use YYYY-MM-DD.");
  const startedAt = finite(now());
  const visible = sessions.filter(isVisibleFocus);
  const effective = visible.filter(isEffective);
  const effectiveDays = effective.map((session) => sessionDay(session, timeZone));
  const streaks = consecutiveStreaks(effectiveDays);
  const startOfWeek = weekStart(currentDate, Math.max(0, Math.min(6, Math.trunc(finite(weekStartsOn, 1)))));
  const endOfWeek = addDays(startOfWeek, 6);
  const previousStart = addDays(startOfWeek, -7);
  const previousEnd = addDays(startOfWeek, -1);
  const today = effective.filter((session) => sessionDay(session, timeZone) === currentDate);
  const subjectTotals = {};
  for (const session of effective) {
    const key = String(session.subjectId || session.taskSnapshot?.subjectId || "uncategorized");
    subjectTotals[key] = (subjectTotals[key] || 0) + finite(session.effectiveMs);
  }
  const subjectMinutes = Object.fromEntries(Object.entries(subjectTotals)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => [key, minutes(value)]));
  const interrupted = visible.filter((session) => session.reason === "interrupted").length;
  const plannedCycles = tasks.reduce((total, task) => total + Math.max(0, finite(task.estimatedCycles)), 0);
  const completedCycles = tasks.reduce((total, task) => total + Math.max(0, finite(task.completedCycles)), 0);
  const todayCompletedTasks = tasks.filter((task) => task.status === "completed"
    && localDay(task.fieldTimes?.status || task.updatedAt || 0, timeZone) === currentDate).length;

  const result = Object.freeze({
    todayEffectiveMinutes: minutes(today.reduce((sum, session) => sum + finite(session.effectiveMs), 0)),
    todayCompletedSessions: today.length,
    todayManualSessions: today.filter((session) => session.source === "manual").length,
    todayCompletedTasks,
    currentStreakDays: currentStreak(streaks.sorted, currentDate),
    longestStreakDays: streaks.longest,
    thisWeekEffectiveMinutes: sumEffective(effective, startOfWeek, endOfWeek),
    previousWeekEffectiveMinutes: sumEffective(effective, previousStart, previousEnd),
    subjectMinutes: Object.freeze(subjectMinutes),
    interruptionRate: visible.length ? Math.round((interrupted / visible.length) * 1_000) / 10 : 0,
    plannedCycleCompletionRate: plannedCycles ? Math.round((Math.min(completedCycles, plannedCycles) / plannedCycles) * 1_000) / 10 : 0,
  });
  performance?.record?.("focusHistory", Math.max(0, finite(now()) - startedAt));
  return result;
}

export function filterFocusHistory(records = [], filters = {}) {
  const query = String(filters.query || "").trim().toLocaleLowerCase("zh-CN");
  return records.filter((record) => {
    if (!isVisibleFocus(record)) return false;
    const day = sessionDay(record, filters.timeZone || "UTC");
    if (filters.start && day < filters.start) return false;
    if (filters.end && day > filters.end) return false;
    if (filters.subjectId && record.subjectId !== filters.subjectId) return false;
    if (filters.taskId && record.taskId !== filters.taskId) return false;
    if (filters.source && record.source !== filters.source) return false;
    if (filters.reason && record.reason !== filters.reason) return false;
    if (query) {
      const haystack = [record.note, record.taskSnapshot?.title, record.subjectId, record.chapterId]
        .map((value) => String(value || "").toLocaleLowerCase("zh-CN")).join(" ");
      if (!haystack.includes(query)) return false;
    }
    return true;
  }).sort((left, right) => finite(right.endedAt) - finite(left.endedAt) || String(left.revisionId).localeCompare(String(right.revisionId)));
}

export function exportFocusJson(data = {}) {
  return JSON.stringify({
    schemaVersion: 2,
    exportedAt: data.exportedAt || new Date().toISOString(),
    tasks: Array.isArray(data.tasks) ? data.tasks : [],
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
    preferences: data.preferences && typeof data.preferences === "object" ? data.preferences : {},
  }, null, 2);
}

function safeSpreadsheetValue(value) {
  const text = String(value ?? "");
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

function csvCell(value) {
  const safe = safeSpreadsheetValue(value);
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function exportFocusCsv(data = {}) {
  const tasks = new Map((Array.isArray(data.tasks) ? data.tasks : []).map((task) => [task.id, task]));
  const header = ["session_id", "revision_id", "local_day", "task_id", "task_title", "subject_id", "source", "reason", "planned_minutes", "effective_minutes", "paused_minutes", "started_at", "ended_at", "time_zone", "note"];
  const rows = (Array.isArray(data.sessions) ? data.sessions : []).map((session) => {
    const task = tasks.get(session.taskId) || session.taskSnapshot || {};
    return [
      session.id, session.revisionId, session.localDay, session.taskId, task.title, session.subjectId,
      session.source, session.reason, minutes(session.plannedMs), minutes(session.effectiveMs), minutes(session.pausedMs),
      session.startedAt, session.endedAt, session.timeZone, session.note,
    ].map(csvCell).join(",");
  });
  return `${header.join(",")}\r\n${rows.join("\r\n")}${rows.length ? "\r\n" : ""}`;
}

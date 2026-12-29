const crypto = require("crypto");
const CareCircleMember = require("../models/CareCircleMember");
const CareTask = require("../models/CareTask");
const TaskRepeat = require("../models/TaskRepeat");
const { MEMBERSHIP_STATUS, TASK_STATUS } = require("../constants/roles");

/**
 * Repeating tasks. Each day is a normal CareTask, so marking it done, sharing it and older apps work as always.
 * The tasks of the coming week are made when somebody opens the task list; no scheduled job is needed.
 */

const DAYS_AHEAD = 7;
/** What the days copy from the pattern. */
const COPIED = ["title", "description", "category", "priority", "timeSlot", "exactTime", "assignedTo", "location"];
const OPEN = { $in: [TASK_STATUS.PENDING, TASK_STATUS.IN_PROGRESS] };

const pick = (from) => Object.fromEntries(COPIED.map((field) => [field, from[field] ?? null]));
const addDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
const later = (a, b) => (a > b ? a : b);
const todayInIndia = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
/** Somebody in America may still have yesterday. Days before that are over: they are not made any more. */
const firstUsefulDay = () => addDays(todayInIndia(), -1);

/** The same day always gets the same id, so two phones asking at once cannot make it twice. */
const idFor = (repeat, day) => crypto.createHash("sha256").update(`${repeat._id}:${day}`).digest("hex").slice(0, 24);

/** Makes the tasks from `from` to `to` that are not there yet. */
const makeTasks = async (repeat, from, to, days = repeat.days) => {
  const wanted = [];
  for (let day = from; day <= to; day = addDays(day, 1)) if (days.includes(weekday(day))) wanted.push(day);
  if (!wanted.length) return;

  // Whoever has left the family gets no new work: it is for anyone then.
  if (repeat.assignedTo) {
    const member = { careCircle: repeat.careCircle, user: repeat.assignedTo, membershipStatus: MEMBERSHIP_STATUS.ACTIVE };
    if (!(await CareCircleMember.exists(member))) {
      repeat.assignedTo = null;
      await TaskRepeat.updateOne({ _id: repeat._id }, { assignedTo: null });
    }
  }

  const there = await CareTask.distinct("repeatDate", { repeat: repeat._id, repeatDate: { $in: wanted } });
  const { careCircle, careRecipient, createdBy } = repeat;
  const tasks = wanted
    .filter((day) => !there.includes(day))
    .map((day) => ({ _id: idFor(repeat, day), careCircle, careRecipient, createdBy, ...pick(repeat), dueDate: day, repeat: repeat._id, repeatDate: day }));
  if (!tasks.length) return;
  try {
    await CareTask.insertMany(tasks, { ordered: false });
  } catch (error) {
    if (error.code !== 11000) throw error; // made by another phone meanwhile
  }
};

const makeUntil = async (repeat, to) => {
  await makeTasks(repeat, later(addDays(repeat.madeUntil, 1), firstUsefulDay()), to);
  await TaskRepeat.updateOne({ _id: repeat._id }, { $max: { madeUntil: to } });
};

/** Before the tasks of a family are listed. Never throws: the tasks that are there must still show. */
const makeComingTasks = async (circleId) => {
  try {
    const to = addDays(todayInIndia(), DAYS_AHEAD);
    const repeats = await TaskRepeat.find({ careCircle: circleId, active: true, madeUntil: { $lt: to } });
    await Promise.all(repeats.map((repeat) => makeUntil(repeat, to)));
  } catch (error) {
    console.error("Repeating tasks not made:", error.name);
  }
};

/** At least one week from its first day, also when it starts later. */
const makeFirstTasks = (repeat, start) => makeUntil(repeat, addDays(later(start, todayInIndia()), DAYS_AHEAD));

/** A normal task becomes the first day of a repeating one. Saves the task. */
const startRepeat = async (task, days) => {
  const { careCircle, careRecipient, createdBy, dueDate } = task;
  const repeat = await TaskRepeat.create({ careCircle, careRecipient, createdBy, ...pick(task), days, madeUntil: dueDate });
  task.repeat = repeat._id;
  task.repeatDate = dueDate;
  await task.save();
  await makeFirstTasks(repeat, dueDate);
  return task;
};

/** The days after (and on) this task's day that nobody has done yet, without the task itself. */
const comingOpen = (task) => ({ repeat: task.repeat, _id: { $ne: task._id }, dueDate: { $gte: task.dueDate }, status: OPEN });

/**
 * "This and all coming days": gives the pattern and every open day from here on the new details of `task`.
 * `repeat`: { days } new days, null = stop repeating, undefined = same days. Saves the task.
 * Returns the task to show: the next day when the day of this one is not among the days any more.
 */
const changeRepeat = async (task, repeat) => {
  const pattern = task.repeat && (await TaskRepeat.findOne({ _id: task.repeat, active: true }));
  if (!pattern) {
    if (repeat) return startRepeat(task, repeat.days);
    await task.save();
    return task;
  }

  if (repeat === null) {
    const coming = comingOpen(task);
    pattern.active = false;
    await pattern.save();
    await CareTask.deleteMany(coming);
    task.repeat = null;
    task.repeatDate = null;
    await task.save();
    return task;
  }

  const days = repeat?.days ?? [...pattern.days];
  const added = days.filter((day) => !pattern.days.includes(day));
  Object.assign(pattern, pick(task), { days });
  await pattern.save();
  await task.save();

  const coming = await CareTask.find(comingOpen(task)).select("repeatDate").lean();
  const stays = ({ repeatDate }) => days.includes(weekday(repeatDate));
  const ids = (list) => ({ _id: { $in: list.map((item) => item._id) }, status: OPEN });
  await CareTask.deleteMany(ids(coming.filter((item) => !stays(item))));
  await CareTask.updateMany(ids(coming.filter(stays)), { $set: pick(task), $inc: { editVersion: 1 } });
  // Only the new weekdays, so a day somebody deleted does not come back.
  if (added.length) await makeTasks(pattern, later(task.dueDate, firstUsefulDay()), pattern.madeUntil, added);

  if (stays(task) || !OPEN.$in.includes(task.status)) return task;
  const next = await CareTask.findOne(comingOpen(task)).sort({ dueDate: 1 });
  if (!next) return task;
  await task.deleteOne();
  return next;
};

/** "Delete this and all coming days", without the task itself. What was done stays. */
const endRepeat = async (task) => {
  await TaskRepeat.updateOne({ _id: task.repeat }, { active: false });
  await CareTask.deleteMany(comingOpen(task));
};

module.exports = { addDays, makeComingTasks, makeFirstTasks, changeRepeat, endRepeat };

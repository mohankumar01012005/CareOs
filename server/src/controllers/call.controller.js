const Call = require("../models/Call");
const CareCircle = require("../models/CareCircle");
const CareCircleMember = require("../models/CareCircleMember");
const { MEMBERSHIP_STATUS } = require("../constants/roles");
const { notifyCall, notifyCallMissed, notifyCallStopped } = require("../utils/notify.util");
const { bumpChange } = require("../utils/changes.util");
const { isCallsConfigured, roomTicket, closeRoom } = require("../utils/livekit.util");
const { callToken, readCallToken } = require("../utils/token.util");

/**
 * Audio and video calls inside the family group. This server knows who is called and who answered; the sound and
 * picture go through LiveKit. There is no clock running here (serverless): whoever asks about a call first
 * brings it up to date (settle), so ringing always stops in time.
 */

const EVERYONE = "all";
const RING_MS = 45 * 1000;
/** Longer for somebody who took the call while the app was closed. */
const OPENING_MS = 20 * 1000;
/** An app that crashed or lost the internet stops saying "still here". */
const GONE_MS = 75 * 1000;
const PAGE = 30;

const PEOPLE = [
  { path: "people.user", select: "name profilePhoto" },
  { path: "startedBy", select: "name profilePhoto" },
];
const load = (id) => Call.findById(id).populate(PEOPLE);
const idOf = (user) => String(user?._id ?? user);
const count = (call, state) => call.people.filter((p) => p.state === state).length;

const show = (call) => ({
  id: call._id,
  circleId: call.careCircle,
  video: call.video,
  everyone: call.everyone,
  startedBy: { id: call.startedBy?._id ?? null, name: call.startedBy?.name ?? null },
  people: call.people.map(({ user, state, rangAt }) => ({
    id: user?._id ?? null,
    name: user?.name ?? null,
    profilePhoto: user?.profilePhoto ?? null,
    state,
    ringing: state === "RINGING" && !!rangAt,
  })),
  createdAt: call.createdAt,
  answeredAt: call.answeredAt,
  endedAt: call.endedAt,
  // Clocks of phones can be wrong, so the time left and not the time of day.
  ringSeconds: call.endedAt ? 0 : Math.max(0, Math.ceil((call.ringUntil - Date.now()) / 1000)),
});

const tellMissed = (call, careCircle, userIds) =>
  userIds.length ? notifyCallMissed({ careCircle, actor: call.startedBy, call, userIds }) : undefined;
const ringing = (call) => call.people.filter((p) => p.state === "RINGING").map((p) => p.user);

/** Only one of several requests at the same moment ends the call, so nobody is told twice. */
const finish = async (id, careCircle) => {
  const before = await Call.findOneAndUpdate(
    { _id: id, endedAt: null },
    { $set: { endedAt: new Date(), "people.$[r].state": "MISSED", "people.$[j].state": "LEFT" } },
    { arrayFilters: [{ "r.state": "RINGING" }, { "j.state": "JOINED" }], returnDocument: "before" }
  );
  const call = await load(id);
  if (before) {
    await Promise.all([tellMissed(call, careCircle, ringing(before)), closeRoom(String(id)), bumpChange(careCircle._id, "calls")]);
  }
  return call;
};

/** Rings no longer than allowed, forgets apps that went silent, and ends a call that nobody is in any more. */
const settle = async (call, careCircle) => {
  if (!call || call.endedAt) return call;
  const now = Date.now();
  const silent = new Date(now - GONE_MS);
  let changed = false;

  if (call.people.some((p) => p.state === "JOINED" && p.lastSeenAt < silent)) {
    await Call.updateOne(
      { _id: call._id, endedAt: null },
      { $set: { "people.$[p].state": "LEFT" } },
      { arrayFilters: [{ "p.state": "JOINED", "p.lastSeenAt": { $lt: silent } }] }
    );
    changed = true;
  }
  if (call.ringUntil <= now && ringing(call).length) {
    const before = await Call.findOneAndUpdate(
      { _id: call._id, endedAt: null, "people.state": "RINGING" },
      { $set: { "people.$[r].state": "MISSED" } },
      { arrayFilters: [{ "r.state": "RINGING" }], returnDocument: "before" }
    );
    if (before) await tellMissed(call, careCircle, ringing(before));
    changed = true;
  }
  const fresh = changed ? await load(call._id) : call;
  if (fresh.endedAt) return fresh;

  const here = count(fresh, "JOINED");
  const waiting = count(fresh, "RINGING");
  // With two people it is over when one leaves. In a group the others go on, once somebody answered.
  const over = !here || (here + waiting < 2 && (!fresh.everyone || !fresh.answeredAt));
  if (over) return finish(fresh._id, careCircle);
  if (changed) await bumpChange(careCircle._id, "calls");
  return fresh;
};

/** Puts one person in this state. Null when the call is over or they are not in it. */
const setState = (id, userId, state, from) =>
  Call.findOneAndUpdate(
    { _id: id, endedAt: null, people: { $elemMatch: { user: userId, ...(from && { state: from }) } } },
    { $set: { "people.$.state": state, "people.$.lastSeenAt": new Date() } },
    { returnDocument: "after" }
  );

/** Come in: the first answer, coming back, or joining a group call later. Null when it is over. */
const enter = async (call, req) => {
  let joined = await setState(call._id, req.userId, "JOINED");
  if (!joined && call.everyone) {
    joined = await Call.findOneAndUpdate(
      { _id: call._id, endedAt: null, "people.user": { $ne: req.userId } },
      { $push: { people: { user: req.userId, state: "JOINED", lastSeenAt: new Date() } } },
      { returnDocument: "after" }
    );
  }
  if (!joined) return null;
  if (idOf(call.startedBy) !== String(req.userId)) {
    await Promise.all([
      Call.updateOne({ _id: call._id, answeredAt: null }, { $set: { answeredAt: new Date() } }),
      notifyCallStopped({ careCircle: req.careCircle, call, userId: req.userId }), // my other phones
    ]);
  }
  return load(call._id);
};

/** Other calls I am still in, e.g. after the app crashed: nobody can be in two. */
const leaveOthers = async (userId, except) => {
  const others = await Call.find({ _id: { $ne: except }, endedAt: null, people: { $elemMatch: { user: userId, state: "JOINED" } } });
  for (const { _id, careCircle: circleId } of others) {
    await setState(_id, userId, "LEFT", "JOINED");
    await settle(await load(_id), await CareCircle.findById(circleId).populate("careRecipient"));
  }
};

const answerWith = (res, req, call, status = 200) =>
  res.status(status).json({
    success: true,
    data: { call: show(call), room: roomTicket({ room: String(call._id), userId: req.userId, name: req.user.name }) },
  });
const refuse = (res, status, code, message, data) => res.status(status).json({ success: false, code, message, ...(data && { data }) });
const isOver = (res, call) => refuse(res, 410, "CALL_OVER", "This call is over.", call && { call: show(call) });

const needsCalls = (req, res, next) =>
  isCallsConfigured() ? next() : refuse(res, 503, "CALLS_NOT_CONFIGURED", "Calls are not set up on this server yet.");

/** The role never matters: everybody in the group rings, except me. */
const peopleToRing = async (req, other) =>
  CareCircleMember.distinct("user", {
    careCircle: req.careCircle._id,
    membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
    ...(other === EVERYONE ? { user: { $ne: req.userId } } : { user: other }),
  });

const busyAmong = async (users) => {
  const now = Date.now();
  const open = await Call.find({ endedAt: null, "people.user": { $in: users } }).lean();
  const isBusy = (id) =>
    open.some((c) =>
      c.people.some(
        (p) => String(p.user) === String(id) && ((p.state === "JOINED" && p.lastSeenAt > now - GONE_MS) || (p.state === "RINGING" && c.ringUntil > now))
      )
    );
  return users.filter(isBusy).map(String);
};

/** POST /api/care-circles/:circleId/calls  Body: { with: "all" | user id, video } */
const startCall = async (req, res, next) => {
  try {
    const { with: other, video } = req.body;
    const everyone = other === EVERYONE;
    const me = String(req.userId);
    if (other === me) return refuse(res, 400, "VALIDATION_ERROR", "You cannot call yourself.");
    const users = await peopleToRing(req, other);
    if (!users.length) return refuse(res, 404, "CALL_NOBODY", "Nobody can be called here.");

    const circleId = String(req.careCircle._id);
    const key = `${circleId}|${everyone ? EVERYONE : [me, other].sort().join("|")}`;
    // Already going on, or both called each other at the same moment: come in instead of a second call.
    const joinOpen = async () => {
      const open = await settle(await Call.findOne({ key, endedAt: null }).populate(PEOPLE), req.careCircle);
      return open && !open.endedAt ? enter(open, req) : null;
    };
    const open = await joinOpen();
    await leaveOthers(req.userId, open?._id);
    if (open) return answerWith(res, req, open);

    const now = new Date();
    const busy = await busyAmong(users);
    const nobodyFree = busy.length === users.length;
    const record = {
      careCircle: circleId,
      startedBy: me,
      video: !!video,
      everyone,
      key,
      ringUntil: new Date(now.getTime() + RING_MS),
      endedAt: nobodyFree ? now : null,
      people: [
        { user: me, state: nobodyFree ? "LEFT" : "JOINED", lastSeenAt: now },
        ...users.map((user) => ({ user, state: busy.includes(String(user)) ? "BUSY" : "RINGING" })),
      ],
    };
    let created;
    try {
      await Call.init(); // the one-open-call rule must exist before the first call
      created = await Call.create(record);
    } catch (error) {
      if (error.code !== 11000) throw error;
      const same = await joinOpen();
      return same ? answerWith(res, req, same) : isOver(res);
    }
    const call = await load(created._id);
    await Promise.all([
      tellMissed(call, req.careCircle, busy),
      nobodyFree ? undefined : notifyCall({ careCircle: req.careCircle, actor: req.user, call, userIds: ringing(created), seconds: RING_MS / 1000 }),
    ]);
    if (nobodyFree) return refuse(res, 409, "PERSON_BUSY", "Already in another call.", { call: show(call) });
    return answerWith(res, req, call, 201);
  } catch (error) {
    return next(error);
  }
};

/** GET /api/care-circles/:circleId/calls?before=<call id> - calls I was called to or made, newest first. */
const listCalls = async (req, res, next) => {
  try {
    const calls = await Call.find({
      careCircle: req.careCircle._id,
      "people.user": req.userId,
      endedAt: { $ne: null },
      ...(req.query.before && { _id: { $lt: req.query.before } }),
    })
      .sort({ _id: -1 })
      .limit(PAGE + 1)
      .populate(PEOPLE);
    return res.json({ success: true, data: { calls: calls.slice(0, PAGE).map(show), hasMore: calls.length > PAGE } });
  } catch (error) {
    return next(error);
  }
};

/** GET /api/care-circles/:circleId/calls/open - going on now: calls that ring for me, and the group call I can join. */
const listOpen = async (req, res, next) => {
  try {
    const found = await Call.find({ careCircle: req.careCircle._id, endedAt: null, $or: [{ everyone: true }, { "people.user": req.userId }] }).populate(PEOPLE);
    const calls = (await Promise.all(found.map((call) => settle(call, req.careCircle)))).filter((call) => !call.endedAt);
    return res.json({
      success: true,
      data: {
        // The slip lets the phone ring and decline when no push came.
        calls: calls.map((call) => ({ ...show(call), slip: callToken({ callId: call._id, userId: req.userId }) })),
      },
    });
  } catch (error) {
    return next(error);
  }
};

/** Loads the call of the address and brings it up to date. */
const findCall = async (req, res, next) => {
  try {
    const call = await Call.findOne({ _id: req.params.callId, careCircle: req.careCircle._id }).populate(PEOPLE);
    const mine = call?.everyone || call?.people.some((p) => idOf(p.user) === String(req.userId));
    if (!mine) return refuse(res, 404, "CALL_NOT_FOUND", "This call was not found.");
    req.call = await settle(call, req.careCircle);
    return next();
  } catch (error) {
    return next(error);
  }
};

const getCall = (req, res) => res.json({ success: true, data: { call: show(req.call) } });

/** POST …/:callId/answer - also to come back, or to join a group call later. */
const answerCall = async (req, res, next) => {
  try {
    const call = req.call.endedAt ? null : await enter(req.call, req);
    if (!call) return isOver(res, req.call);
    await leaveOthers(req.userId, call._id);
    return answerWith(res, req, call);
  } catch (error) {
    return next(error);
  }
};

const decline = async (call, careCircle, userId) => {
  const declined = await setState(call._id, userId, "DECLINED", "RINGING");
  if (!declined) return load(call._id);
  await notifyCallStopped({ careCircle, call, userId });
  return settle(await load(call._id), careCircle);
};

/** POST …/:callId/decline */
const declineCall = async (req, res, next) => {
  try {
    return res.json({ success: true, data: { call: show(await decline(req.call, req.careCircle, req.userId)) } });
  } catch (error) {
    return next(error);
  }
};

/** POST …/:callId/leave - hang up. Before anybody answered this ends the ringing. */
const leaveCall = async (req, res, next) => {
  try {
    let { call } = req;
    if (await setState(call._id, req.userId, "LEFT", "JOINED")) {
      call = await load(call._id);
      // The one who called gives up: the others must not go on ringing.
      const givesUp = !call.answeredAt && idOf(call.startedBy) === String(req.userId);
      call = givesUp ? await finish(call._id, req.careCircle) : await settle(call, req.careCircle);
    }
    return res.json({ success: true, data: { call: show(call) } });
  } catch (error) {
    return next(error);
  }
};

/** POST …/:callId/alive - every 20 seconds while in the call. */
const stillHere = async (req, res, next) => {
  try {
    res.locals.nothingNew = true;
    const updated = req.call.endedAt ? null : await setState(req.call._id, req.userId, "JOINED", "JOINED");
    // Was silent too long (no internet) and is back: count them again.
    if (!updated && !req.call.endedAt) await setState(req.call._id, req.userId, "JOINED", "LEFT");
    return res.json({ success: true, data: { call: show(await load(req.call._id)) } });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/notifications/call  Body: { call: slip, action: "ringing" | "accepting" | "decline" }
 * The phone itself, while the app is closed and without a login. The slip came with the push; it cannot answer the call,
 * only say that the app is being opened for it (accepting), which can take some seconds on a slow phone.
 */
const callFromPhone = async (req, res, next) => {
  try {
    let slip;
    try {
      slip = readCallToken(req.body?.call);
    } catch {
      return refuse(res, 400, "SLIP_INVALID", "This call slip is not valid any more.");
    }
    const found = await Call.findById(slip.callId).populate(PEOPLE);
    const careCircle = found && (await CareCircle.findById(found.careCircle).populate("careRecipient"));
    if (!careCircle) return res.json({ success: true, data: { ringing: false } });
    let call = await settle(found, careCircle);
    const mine = () => call.people.find((p) => idOf(p.user) === slip.userId);

    if (req.body.action === "decline") {
      call = await decline(call, careCircle, slip.userId);
      await bumpChange(careCircle._id, "calls");
    } else if (req.body.action === "accepting") {
      await Call.updateOne(
        { _id: call._id, endedAt: null, people: { $elemMatch: { user: slip.userId, state: "RINGING" } } },
        { $max: { ringUntil: new Date(Date.now() + OPENING_MS) } }
      );
    } else if (mine()?.state === "RINGING" && !mine().rangAt) {
      await Call.updateOne({ _id: call._id, people: { $elemMatch: { user: slip.userId, state: "RINGING" } } }, { $set: { "people.$.rangAt": new Date() } });
    }
    const { state } = mine() ?? {};
    return res.json({
      success: true,
      data: { ringing: !call.endedAt && state === "RINGING", missed: state === "MISSED", photo: call.startedBy?.profilePhoto ?? null },
    });
  } catch (error) {
    return next(error);
  }
};

/** Every 15 minutes: calls that nobody asked about any more, because the phones went off. */
const closeForgottenCalls = async () => {
  const calls = await Call.find({ endedAt: null, createdAt: { $lt: new Date(Date.now() - GONE_MS) } }).populate(PEOPLE);
  let closed = 0;
  for (const call of calls) {
    const careCircle = await CareCircle.findById(call.careCircle).populate("careRecipient");
    if (careCircle && (await settle(call, careCircle)).endedAt) closed += 1;
  }
  return closed;
};

module.exports = { needsCalls, startCall, listCalls, listOpen, findCall, getCall, answerCall, declineCall, leaveCall, stillHere, callFromPhone, closeForgottenCalls };

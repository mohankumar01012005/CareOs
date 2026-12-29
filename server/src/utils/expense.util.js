/** Sharing costs. All amounts are whole paise, so nothing is lost or made up by rounding. */

/**
 * Parts of one entry: [{ user, amount }], as the family chose them, or equal parts. Together exactly `amount`. Whole rupees stay whole rupees
 * (100 between 3 is 34 + 33 + 33); who carries the rupee that is left over depends on the entry, not on the person.
 */
const sharesOf = ({ _id, amount, splitBetween, customShares }) => {
  if (customShares?.length) return customShares.map((s) => ({ user: String(s.user), amount: s.amount }));
  const people = splitBetween.map(String).sort();
  const unit = amount % 100 === 0 ? 100 : 1;
  const units = amount / unit;
  const each = Math.floor(units / people.length);
  const left = units % people.length;
  const first = parseInt(String(_id).slice(-6), 16) % people.length || 0;
  return people.map((user, i) => ({
    user,
    amount: (each + ((i - first + people.length) % people.length < left ? 1 : 0)) * unit,
  }));
};

/** Per person: what they paid minus what they should carry. Plus = gets money back. Together always 0. */
const balancesOf = (entries) => {
  const balance = new Map();
  const add = (user, amount) => balance.set(user, (balance.get(user) || 0) + amount);
  for (const entry of entries) {
    add(String(entry.paidBy), entry.amount);
    for (const share of sharesOf(entry)) add(share.user, -share.amount);
  }
  return balance;
};

/** Who gives whom how much so that everyone is even, with few payments: the biggest debt goes to the biggest credit. */
const settlementsOf = (balance) => {
  const sorted = (sign) =>
    [...balance]
      .filter(([, amount]) => amount * sign > 0)
      .map(([user, amount]) => ({ user, amount: Math.abs(amount) }))
      .sort((a, b) => b.amount - a.amount || (a.user < b.user ? -1 : 1));
  const debts = sorted(-1);
  const credits = sorted(1);
  const result = [];
  while (debts.length && credits.length) {
    const amount = Math.min(debts[0].amount, credits[0].amount);
    result.push({ from: debts[0].user, to: credits[0].user, amount });
    debts[0].amount -= amount;
    credits[0].amount -= amount;
    if (!debts[0].amount) debts.shift();
    if (!credits[0].amount) credits.shift();
  }
  return result;
};

module.exports = { sharesOf, balancesOf, settlementsOf };

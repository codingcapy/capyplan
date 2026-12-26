const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PASSWORD = "loadtest-password"; // matches LOADTEST_PASSWORD in shared.ts

const rows = fs
  .readFileSync(path.join(__dirname, "users.csv"), "utf8")
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => {
    const [email, token, planIds] = line.split(",");
    return { email, token, planIds: planIds.split("|").map(Number) };
  });

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const uid = () => crypto.randomUUID().slice(0, 8);
const body = (build) => (req, context, events, next) => {
  req.json = build(context.vars);
  return next();
};

module.exports = {
  seededUser: (context, events, done) => {
    const row = pick(rows);
    Object.assign(context.vars, row, {
      planId: pick(row.planIds),
      password: PASSWORD,
    });
    return done();
  },

  login: body((v) => ({ email: v.email, password: v.password })),
  signup: body(() => {
    const username = `lt-s-${uid()}`;
    return {
      username,
      email: `${username}@loadtest.local`,
      password: PASSWORD,
    };
  }),

  switchPlan: body((v) => ({ currentPlan: v.planId })),
  renamePlan: body((v) => ({ planId: v.planId, title: `lt ${uid()}` })),
  currency: body((v) => ({ planId: v.planId, currency: "$" })),
  yearOfBirth: body((v) => ({ planId: v.planId, yearOfBirth: "1990" })),
  location: body((v) => ({ planId: v.planId, location: "Canada" })),

  createPlan: body(() => ({ title: `lt ${uid()}` })),
  deletePlan: body((v) => ({ planId: v.ownPlanId })),

  createIncome: body((v) => ({
    planId: v.ownPlanId,
    company: "lt",
    position: "lt",
    amount: 100000,
    tax: 1000,
  })),
  updateIncome: body((v) => ({ incomeId: v.incomeId, amount: 200000 })),
  deleteIncome: body((v) => ({ incomeId: v.incomeId })),

  createExpenditure: body((v) => ({
    planId: v.ownPlanId,
    name: "lt",
    amount: 1000,
  })),
  updateExpenditure: body((v) => ({
    expenditureId: v.expenditureId,
    amount: 2000,
  })),
  deleteExpenditure: body((v) => ({ expenditureId: v.expenditureId })),

  createAsset: body((v) => ({
    planId: v.ownPlanId,
    name: "lt",
    value: 1000,
    roi: 100,
  })),
  updateAsset: body((v) => ({ assetId: v.assetId, value: 2000 })),
  deleteAsset: body((v) => ({ assetId: v.assetId })),

  createLiability: body((v) => ({
    planId: v.ownPlanId,
    name: "lt",
    amount: 1000,
    interest: 100,
  })),
  updateLiability: body((v) => ({ liabilityId: v.liabilityId, amount: 2000 })),
  deleteLiability: body((v) => ({ liabilityId: v.liabilityId })),

  createGoal: body((v) => ({
    planId: v.ownPlanId,
    name: "lt",
    amount: 1000,
    targetDate: "2030-01-01",
  })),
  updateGoal: body((v) => ({ financialGoalId: v.goalId, amount: 2000 })),
  deleteGoal: body((v) => ({ financialGoalId: v.goalId })),
};

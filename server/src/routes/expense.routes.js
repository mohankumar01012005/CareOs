const express = require("express");
const multer = require("multer");
const expenses = require("../controllers/expense.controller");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership, requireCircleRole } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { MAX_DOCUMENT_FILE_SIZE_BYTES } = require("../utils/s3.util");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");
const { expenseIdRules, listRules, createExpenseRules, updateExpenseRules, paymentRules } = require("../validators/expense.validator");

/** /api/care-circles/:circleId/expenses — the family and the patient. Helpers and doctors see nothing of it. */
const router = express.Router({ mergeParams: true });
router.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership, requireCircleRole(expenses.EXPENSE_ROLES));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOCUMENT_FILE_SIZE_BYTES, files: 1 } });

router.get("/", listRules, validate, expenses.listExpenses);
router.post("/", createExpenseRules, validate, expenses.createExpense);
router.post("/payments", paymentRules, validate, expenses.createPayment);
router.get("/:expenseId", expenseIdRules, validate, expenses.getExpense);
router.patch("/:expenseId", expenseIdRules, updateExpenseRules, validate, expenses.updateExpense);
router.delete("/:expenseId", expenseIdRules, validate, expenses.deleteExpense);
router.get("/:expenseId/bill", expenseIdRules, validate, expenses.getBillLink);
router.post("/:expenseId/bill", expenseIdRules, validate, upload.single("file"), expenses.saveBill);
router.delete("/:expenseId/bill", expenseIdRules, validate, expenses.removeBill);

module.exports = router;

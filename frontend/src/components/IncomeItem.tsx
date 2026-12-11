import { FaCheck, FaTrashCan, FaXmark } from "react-icons/fa6";
import { MdModeEditOutline } from "react-icons/md";
import { Income } from "../../../schemas/incomes";
import { useState } from "react";
import {
  useDeleteIncomeMutation,
  useUpdateIncomeMutation,
} from "../lib/api/incomes";

export function IncomeItem(props: { income: Income; currency: string }) {
  const [editMode, setEditMode] = useState(false);
  const [companyContent, setCompanyContent] = useState(props.income.company);
  const [positionContent, setPositionContent] = useState(props.income.position);
  const [amountContent, setAmountContent] = useState(
    String(props.income.amount / 100),
  );
  const [taxContent, setTaxContent] = useState(String(props.income.tax / 100));
  const { mutate: deleteIncome, isPending: deleteIncomePending } =
    useDeleteIncomeMutation();
  const { mutate: updateIncome, isPending: updateIncomePending } =
    useUpdateIncomeMutation();
  const [notification, setNotification] = useState("");

  function handleStartEdit() {
    setCompanyContent(props.income.company);
    setPositionContent(props.income.position);
    setAmountContent(String(props.income.amount / 100));
    setTaxContent(String(props.income.tax / 100));
    setNotification("");
    setEditMode(true);
  }

  function handleSubmitEditIncome(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (updateIncomePending) return;
    const amount = Math.round(parseFloat(amountContent) * 100);
    const tax = Math.round(parseFloat(taxContent) * 100);
    if (!Number.isFinite(amount) || !Number.isFinite(tax)) {
      setNotification("Amount and tax must be valid numbers");
      return;
    }
    updateIncome(
      {
        incomeId: props.income.incomeId,
        company: companyContent,
        position: positionContent,
        amount,
        tax,
      },
      {
        onSuccess: () => {
          setNotification("");
          setEditMode(false);
        },
        onError: (errorMessage) => setNotification(errorMessage.toString()),
      },
    );
  }

  function handleSubmitDeleteIncome() {
    if (deleteIncomePending) return;
    setNotification("");
    deleteIncome(
      { incomeId: props.income.incomeId },
      { onError: (error) => setNotification(error.message) },
    );
  }

  return (
    <div>
      {editMode ? (
        <form
          data-testid="income-edit-form"
          onSubmit={handleSubmitEditIncome}
          className="my-2"
        >
          <div className="flex flex-col xl:flex-row xl:justify-between gap-2">
            <div className="xl:w-[25%]">
              <div className="xl:hidden w-[100px] inline-block">Company:</div>
              <input
                type="text"
                name="company"
                aria-label="Edit income company"
                value={companyContent}
                onChange={(e) => setCompanyContent(e.target.value)}
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <div className="xl:w-[25%]">
              <div className="xl:hidden w-[100px] inline-block">Position:</div>
              <input
                type="text"
                name="position"
                aria-label="Edit income position"
                value={positionContent}
                onChange={(e) => setPositionContent(e.target.value)}
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <div className="xl:w-[25%]">
              <div className="xl:hidden w-[100px] inline-block">Amount:</div>
              <input
                type="number"
                step="any"
                min="0"
                name="amount"
                aria-label="Edit income amount"
                value={amountContent}
                onChange={(e) => setAmountContent(e.target.value)}
                required
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <div className="xl:w-[25%]">
              <div className="xl:hidden w-[100px] inline-block">Tax %:</div>
              <input
                type="number"
                step="any"
                min="0"
                max="100"
                name="tax"
                aria-label="Edit income tax percent"
                value={taxContent}
                onChange={(e) => setTaxContent(e.target.value)}
                required
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <button
              type="submit"
              aria-label="Save income"
              className="w-[35px] cursor-pointer text-green-500 flex items-center justify-center"
            >
              <FaCheck />
            </button>
            <button
              type="button"
              aria-label="Cancel editing income"
              onClick={() => setEditMode(false)}
              className="w-[35px] cursor-pointer text-red-500 flex items-center justify-center"
            >
              <FaXmark />
            </button>
          </div>
          <div>{notification}</div>
        </form>
      ) : (
        <div data-testid="income-item" className="flex justify-between my-2">
          <div data-testid="income-company" className="w-[25%]">
            {props.income.company}
          </div>
          <div data-testid="income-position" className="w-[25%]">
            {props.income.position}
          </div>
          <div data-testid="income-amount" className="w-[25%]">
            {props.currency}
            {(props.income.amount / 100).toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
          <div data-testid="income-tax" className="w-[25%]">
            {props.income.tax / 100}%
          </div>
          <button
            type="button"
            aria-label="Edit income"
            onClick={handleStartEdit}
            className="w-[35px] cursor-pointer flex items-center justify-center"
          >
            <MdModeEditOutline size={20} />
          </button>
          <button
            type="button"
            aria-label="Delete income"
            onClick={handleSubmitDeleteIncome}
            className="text-red-400 w-[35px] cursor-pointer flex items-center justify-center"
          >
            <FaTrashCan size={20} />
          </button>
        </div>
      )}
      {!editMode && notification && (
        <div data-testid="income-notification">{notification}</div>
      )}
    </div>
  );
}

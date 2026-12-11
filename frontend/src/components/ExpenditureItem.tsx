import { FaCheck, FaTrashCan, FaXmark } from "react-icons/fa6";
import { Expenditure } from "../../../schemas/expenditures";
import { MdModeEditOutline } from "react-icons/md";
import { useState } from "react";
import {
  useDeleteExpenditureMutation,
  useUpdateExpenditureMutation,
} from "../lib/api/expenditures";

export function ExpenditureItem(props: {
  expenditure: Expenditure;
  currency: string;
}) {
  const [editMode, setEditMode] = useState(false);
  const [nameContent, setNameContent] = useState(props.expenditure.name);
  const [amountContent, setAmountContent] = useState(
    String(props.expenditure.amount / 100),
  );
  const { mutate: deleteExpenditure, isPending: deleteExpenditurePending } =
    useDeleteExpenditureMutation();
  const { mutate: updateExpenditure, isPending: updateExpenditurePending } =
    useUpdateExpenditureMutation();
  const [notification, setNotification] = useState("");

  function handleStartEdit() {
    setNameContent(props.expenditure.name);
    setAmountContent(String(props.expenditure.amount / 100));
    setNotification("");
    setEditMode(true);
  }

  function handleSubmitEditExpenditure(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (updateExpenditurePending) return;
    const amount = Math.round(parseFloat(amountContent) * 100);
    if (!Number.isFinite(amount)) {
      setNotification("Amount must be a valid number");
      return;
    }
    updateExpenditure(
      {
        expenditureId: props.expenditure.expenditureId,
        name: nameContent,
        amount,
      },
      {
        onSuccess: () => {
          setNotification("");
          setEditMode(false);
        },
        onError: (error) => setNotification(error.message),
      },
    );
  }

  function handleSubmitDeleteExpenditure() {
    if (deleteExpenditurePending) return;
    setNotification("");
    deleteExpenditure(
      { expenditureId: props.expenditure.expenditureId },
      { onError: (error) => setNotification(error.message) },
    );
  }

  return (
    <div>
      {editMode ? (
        <form
          data-testid="expenditure-edit-form"
          onSubmit={handleSubmitEditExpenditure}
          className="my-2"
        >
          <div className="flex flex-col xl:flex-row xl:justify-between gap-2">
            <div className="xl:w-[50%]">
              <div className="xl:hidden w-[100px] inline-block">Name:</div>
              <input
                type="text"
                name="name"
                aria-label="Edit expenditure name"
                value={nameContent}
                onChange={(e) => setNameContent(e.target.value)}
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <div className="xl:w-[50%]">
              <div className="xl:hidden w-[100px] inline-block">Amount:</div>
              <input
                type="number"
                step="any"
                min="0"
                name="amount"
                aria-label="Edit expenditure amount"
                value={amountContent}
                onChange={(e) => setAmountContent(e.target.value)}
                required
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <button
              type="submit"
              aria-label="Save expenditure"
              className="w-[35px] cursor-pointer text-green-500 flex items-center justify-center"
            >
              <FaCheck />
            </button>
            <button
              type="button"
              aria-label="Cancel editing expenditure"
              onClick={() => setEditMode(false)}
              className="w-[35px] cursor-pointer text-red-500 flex items-center justify-center"
            >
              <FaXmark />
            </button>
          </div>
          <div>{notification}</div>
        </form>
      ) : (
        <div
          data-testid="expenditure-item"
          className="flex justify-between my-2"
        >
          <div data-testid="expenditure-name" className="w-[50%]">
            {props.expenditure.name}
          </div>
          <div data-testid="expenditure-amount" className="w-[50%]">
            {props.currency}
            {(props.expenditure.amount / 100).toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
          <button
            type="button"
            aria-label="Edit expenditure"
            onClick={handleStartEdit}
            className="w-[35px] cursor-pointer flex items-center justify-center"
          >
            <MdModeEditOutline size={20} />
          </button>
          <button
            type="button"
            aria-label="Delete expenditure"
            onClick={handleSubmitDeleteExpenditure}
            className="text-red-400 w-[35px] cursor-pointer flex items-center justify-center"
          >
            <FaTrashCan size={20} />
          </button>
        </div>
      )}
      {!editMode && notification && (
        <div data-testid="expenditure-notification">{notification}</div>
      )}
    </div>
  );
}

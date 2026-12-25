import { MdModeEditOutline } from "react-icons/md";
import { Liability } from "@server/schemas/liabilities";
import { FaCheck, FaTrashCan, FaXmark } from "react-icons/fa6";
import {
  useDeleteLiabilityMutation,
  useUpdateLiabilityMutation,
} from "../lib/api/liabilities";
import { useState } from "react";

export function LiabilityItem(props: {
  liability: Liability;
  currency: string;
}) {
  const [editMode, setEditMode] = useState(false);
  const { mutate: deleteLiability, isPending: deleteLiabilityPending } =
    useDeleteLiabilityMutation();
  const { mutate: updateLiability, isPending: updateLiabilityPending } =
    useUpdateLiabilityMutation();
  const [nameContent, setNameContent] = useState("");
  const [amountContent, setAmountContent] = useState("");
  const [interestContent, setInterestContent] = useState("");
  const [notification, setNotification] = useState("");

  function handleStartEdit() {
    setNameContent(props.liability.name);
    setAmountContent(String(props.liability.amount / 100));
    setInterestContent(String(props.liability.interest / 100));
    setNotification("");
    setEditMode(true);
  }

  function handleSubmitEditLiability(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (updateLiabilityPending) return;
    const amount = Math.round(parseFloat(amountContent) * 100);
    const interest = Math.round(parseFloat(interestContent) * 100);
    if (!Number.isFinite(amount) || !Number.isFinite(interest)) {
      setNotification("Amount and interest must be valid numbers");
      return;
    }
    updateLiability(
      {
        liabilityId: props.liability.liabilityId,
        name: nameContent,
        amount,
        interest,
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

  function handleSubmitDeleteLiability() {
    if (deleteLiabilityPending) return;
    setNotification("");
    deleteLiability(
      { liabilityId: props.liability.liabilityId },
      { onError: (error) => setNotification(error.message) },
    );
  }

  return (
    <div>
      {editMode ? (
        <form
          data-testid="liability-edit-form"
          onSubmit={handleSubmitEditLiability}
          className="my-2"
        >
          <div className="flex flex-col xl:flex-row xl:justify-between gap-2">
            <div className="xl:w-[33%]">
              <div className="xl:hidden w-[100px] inline-block">Name:</div>
              <input
                type="text"
                name="name"
                maxLength={255}
                aria-label="Edit liability name"
                value={nameContent}
                onChange={(e) => setNameContent(e.target.value)}
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <div className="xl:w-[33%]">
              <div className="xl:hidden w-[100px] inline-block">Amount:</div>
              <input
                type="number"
                step="any"
                min="0"
                name="amount"
                aria-label="Edit liability amount"
                value={amountContent}
                onChange={(e) => setAmountContent(e.target.value)}
                required
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <div className="xl:w-[33%]">
              <div className="xl:hidden w-[100px] inline-block">
                Monthly Interest %:
              </div>
              <input
                type="number"
                step="any"
                min="0"
                name="interest"
                aria-label="Edit liability monthly interest percent"
                value={interestContent}
                onChange={(e) => setInterestContent(e.target.value)}
                required
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <button
              type="submit"
              aria-label="Save liability"
              className="w-[35px] cursor-pointer text-green-500 flex items-center justify-center"
            >
              <FaCheck />
            </button>
            <button
              type="button"
              aria-label="Cancel editing liability"
              onClick={() => setEditMode(false)}
              className="w-[35px] cursor-pointer text-red-500 flex items-center justify-center"
            >
              <FaXmark />
            </button>
          </div>
          <div>{notification}</div>
        </form>
      ) : (
        <div data-testid="liability-item" className="flex justify-between my-2">
          <div data-testid="liability-name" className="w-[33%]">
            {props.liability.name}
          </div>
          <div data-testid="liability-amount" className="w-[33%]">
            {props.currency}
            {(props.liability.amount / 100).toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
          <div data-testid="liability-interest" className="w-[33%]">
            {props.liability.interest / 100}%
          </div>
          <button
            type="button"
            aria-label="Edit liability"
            onClick={handleStartEdit}
            className="w-[35px] cursor-pointer flex items-center justify-center"
          >
            <MdModeEditOutline size={20} />
          </button>
          <button
            type="button"
            aria-label="Delete liability"
            onClick={handleSubmitDeleteLiability}
            className="text-red-400 w-[35px] cursor-pointer flex items-center justify-center"
          >
            <FaTrashCan size={20} />
          </button>
        </div>
      )}
      {!editMode && notification && (
        <div data-testid="liability-notification">{notification}</div>
      )}
    </div>
  );
}

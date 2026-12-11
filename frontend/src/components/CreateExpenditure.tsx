import { SetStateAction, useState } from "react";
import { useCreateExpenditureMutation } from "../lib/api/expenditures";
import { Plan } from "@server/schemas/plans";

export function CreateExpenditure(props: {
  plan: Plan;
  setCreateExpenditureMode: (value: SetStateAction<boolean>) => void;
}) {
  const { mutate: createExpenditure, isPending: createExpenditurePending } =
    useCreateExpenditureMutation();
  const [notification, setNotification] = useState("");

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (createExpenditurePending) return;
    const form = new FormData(e.currentTarget);
    const name = String(form.get("name") ?? "");
    const amount = Math.round(parseFloat(String(form.get("amount"))) * 100);
    if (!Number.isFinite(amount)) {
      setNotification("Amount must be a valid number");
      return;
    }
    createExpenditure(
      { planId: props.plan.planId, name, amount },
      {
        onSuccess: () => props.setCreateExpenditureMode(false),
        onError: (error) => setNotification(error.message),
      },
    );
  }

  return (
    <form onSubmit={handleSubmit} className="my-2">
      <div className="flex flex-col xl:flex-row xl:justify-between gap-2">
        <div className="xl:w-[50%]">
          <div className="xl:hidden w-25 inline-block">Name:</div>
          <input
            type="text"
            name="name"
            aria-label="Expenditure name"
            className="px-2 border border-[#777777] rounded"
          />
        </div>
        <div className="xl:w-[50%]">
          <div className="xl:hidden w-25 inline-block">Amount (Monthly):</div>
          <input
            type="number"
            step="any"
            min="0"
            name="amount"
            aria-label="Expenditure amount"
            required
            className="px-2 border border-[#777777] rounded"
          />
        </div>
        <div className="w-17.5"></div>
      </div>
      <div className="flex mt-2">
        <button
          type="button"
          onClick={() => props.setCreateExpenditureMode(false)}
          className="cursor-pointer py-1 px-2 mr-1 bg-[#777777] rounded"
        >
          Cancel
        </button>
        <button
          type="submit"
          className="cursor-pointer py-1 px-2 ml-1 bg-cyan-500 rounded"
        >
          Create
        </button>
      </div>
      <div>{notification}</div>
    </form>
  );
}

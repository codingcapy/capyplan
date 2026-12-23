import { SetStateAction, useState } from "react";
import { useCreateAssetMutation } from "../lib/api/assets";
import { Plan } from "@server/schemas/plans";

export function CreateAsset(props: {
  plan: Plan;
  setCreateAssetMode: (value: SetStateAction<boolean>) => void;
}) {
  const { mutate: createAsset, isPending: createAssetPending } =
    useCreateAssetMutation();
  const [notification, setNotification] = useState("");

  function handleSubmitCreateAsset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (createAssetPending) return;
    const form = new FormData(e.currentTarget);
    const name = String(form.get("name") ?? "");
    const value = Math.round(parseFloat(String(form.get("value"))) * 100);
    const roi = Math.round(parseFloat(String(form.get("roi"))) * 100);
    if (!Number.isFinite(value) || !Number.isFinite(roi)) {
      setNotification("Value and return on investment must be valid numbers");
      return;
    }
    createAsset(
      { planId: props.plan.planId, name, value, roi },
      {
        onSuccess: () => props.setCreateAssetMode(false),
        onError: (error) => setNotification(error.message),
      },
    );
  }

  return (
    <form onSubmit={handleSubmitCreateAsset} className="my-2">
      <div className="flex flex-col xl:flex-row xl:justify-between gap-2">
        <div className="xl:w-[33%]">
          <div className="xl:hidden w-[100px] inline-block">Name:</div>
          <input
            type="text"
            name="name"
            aria-label="Asset name"
            className="px-2 border border-[#777777] rounded"
          />
        </div>
        <div className="xl:w-[33%]">
          <div className="xl:hidden w-[100px] inline-block">Value:</div>
          <input
            type="number"
            step="any"
            min="0"
            name="value"
            aria-label="Asset value"
            required
            className="px-2 border border-[#777777] rounded"
          />
        </div>
        <div className="xl:w-[33%]">
          <div className="xl:hidden w-[100px] inline-block">
            Return on investment %:
          </div>
          <input
            type="number"
            step="any"
            min="-100"
            name="roi"
            aria-label="Asset return on investment percent"
            required
            className="px-2 border border-[#777777] rounded"
          />
        </div>
        <div className="w-[70px]"></div>
      </div>
      <div className="flex mt-2">
        <button
          type="button"
          onClick={() => props.setCreateAssetMode(false)}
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

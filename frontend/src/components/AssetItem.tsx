import { MdModeEditOutline } from "react-icons/md";
import { Asset } from "@server/schemas/assets";
import { FaCheck, FaTrashCan, FaXmark } from "react-icons/fa6";
import {
  useDeleteAssetMutation,
  useUpdateAssetMutation,
} from "../lib/api/assets";
import { useState } from "react";

export function AssetItem(props: { asset: Asset; currency: string }) {
  const [editMode, setEditMode] = useState(false);
  const { mutate: deleteAsset, isPending: deleteAssetPending } =
    useDeleteAssetMutation();
  const { mutate: updateAsset, isPending: updateAssetPending } =
    useUpdateAssetMutation();
  const [nameContent, setNameContent] = useState(props.asset.name);
  const [valueContent, setValueContent] = useState(
    String(props.asset.value / 100),
  );
  const [roiContent, setRoiContent] = useState(String(props.asset.roi / 100));
  const [notification, setNotification] = useState("");

  function handleStartEdit() {
    setNameContent(props.asset.name);
    setValueContent(String(props.asset.value / 100));
    setRoiContent(String(props.asset.roi / 100));
    setNotification("");
    setEditMode(true);
  }

  function handleSubmitEditAsset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (updateAssetPending) return;
    const value = Math.round(parseFloat(valueContent) * 100);
    const roi = Math.round(parseFloat(roiContent) * 100);
    if (!Number.isFinite(value) || !Number.isFinite(roi)) {
      setNotification("Value and return on investment must be valid numbers");
      return;
    }
    updateAsset(
      {
        assetId: props.asset.assetId,
        name: nameContent,
        value,
        roi,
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

  function handleSubmitDeleteAsset() {
    if (deleteAssetPending) return;
    setNotification("");
    deleteAsset(
      { assetId: props.asset.assetId },
      { onError: (error) => setNotification(error.message) },
    );
  }

  return (
    <div>
      {editMode ? (
        <form
          data-testid="asset-edit-form"
          onSubmit={handleSubmitEditAsset}
          className="my-2"
        >
          <div className="flex flex-col xl:flex-row xl:justify-between gap-2">
            <div className="xl:w-[33%]">
              <div className="xl:hidden w-[100px] inline-block">Name:</div>
              <input
                type="text"
                name="name"
                aria-label="Edit asset name"
                value={nameContent}
                onChange={(e) => setNameContent(e.target.value)}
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
                aria-label="Edit asset value"
                value={valueContent}
                onChange={(e) => setValueContent(e.target.value)}
                required
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <div className="xl:w-[33%]">
              <div className="xl:hidden w-[100px] inline-block">
                Return on Investment %:
              </div>
              <input
                type="number"
                step="any"
                min="-100"
                name="roi"
                aria-label="Edit asset return on investment percent"
                value={roiContent}
                onChange={(e) => setRoiContent(e.target.value)}
                required
                className="px-2 border border-[#777777] rounded"
              />
            </div>
            <button
              type="submit"
              aria-label="Save asset"
              className="w-[35px] cursor-pointer text-green-500 flex items-center justify-center"
            >
              <FaCheck />
            </button>
            <button
              type="button"
              aria-label="Cancel editing asset"
              onClick={() => setEditMode(false)}
              className="w-[35px] cursor-pointer text-red-500 flex items-center justify-center"
            >
              <FaXmark />
            </button>
          </div>
          <div>{notification}</div>
        </form>
      ) : (
        <div data-testid="asset-item" className="flex justify-between my-2">
          <div data-testid="asset-name" className="w-[33%]">
            {props.asset.name}
          </div>
          <div data-testid="asset-value" className="w-[33%]">
            {props.currency}
            {(props.asset.value / 100).toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
          <div data-testid="asset-roi" className="w-[33%]">
            {props.asset.roi / 100}%
          </div>
          <button
            type="button"
            aria-label="Edit asset"
            onClick={handleStartEdit}
            className="w-[35px] cursor-pointer flex items-center justify-center"
          >
            <MdModeEditOutline size={20} />
          </button>
          <button
            type="button"
            aria-label="Delete asset"
            onClick={handleSubmitDeleteAsset}
            className="text-red-400 w-[35px] cursor-pointer flex items-center justify-center"
          >
            <FaTrashCan size={20} />
          </button>
        </div>
      )}
      {!editMode && notification && (
        <div data-testid="asset-notification">{notification}</div>
      )}
    </div>
  );
}

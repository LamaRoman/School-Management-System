"use client";

import Image from "next/image";
import { useId, type ChangeEvent } from "react";
import { Camera } from "lucide-react";
import toast from "react-hot-toast";
import { optimizeStudentPhoto } from "./studentPhoto";

interface Props {
  photo?: string;
  onChange: (photo: string) => void;
  processing: boolean;
  onProcessing: (value: boolean) => void;
  disabled: boolean;
}

export default function StudentPhotoPicker({ photo, onChange, processing, onProcessing, disabled }: Props) {
  const id = useId();
  async function select(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    onProcessing(true);
    try {
      const optimized = await optimizeStudentPhoto(file);
      // A different application or student may have been opened during encoding.
      if (input.isConnected) onChange(optimized);
    } catch (error) {
      if (input.isConnected) toast.error(error instanceof Error ? error.message : "Could not optimize this photo.");
    } finally {
      if (input.isConnected) onProcessing(false);
    }
  }

  return <div className="col-span-full">
    <p className="label">Student photo <span className="font-normal text-gray-500">(optional)</span></p>
    <div className="flex items-center gap-3">
      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-gray-200 bg-gray-100">
        {photo ? <Image unoptimized width={64} height={64} src={photo} alt="Student photo preview" className="h-full w-full object-contain" />
          : <Camera size={20} className="text-gray-400" />}
      </div>
      <div>
        <p id={id + "-help"} className="mb-2 text-xs text-gray-600">
          JPG, JPEG, PNG or WebP · Up to 10 MB. Photos are automatically optimized on your device.
        </p>
        <input id={id} type="file" accept=".jpg,.jpeg,.png,.webp" className="peer sr-only"
          aria-describedby={id + "-help"} disabled={disabled || processing} onChange={select} />
        <label htmlFor={id} className="btn-outline inline-flex cursor-pointer items-center gap-2 text-xs peer-focus-visible:ring-2 peer-disabled:opacity-50">
          <Camera size={14} /> <span role="status">{processing ? "Optimizing photo…" : photo ? "Change Photo" : "Upload Photo"}</span>
        </label>
        {photo && <button type="button" disabled={disabled || processing} onClick={() => onChange("")}
          className="ml-2 text-xs text-red-600 hover:underline">Remove</button>}
      </div>
    </div>
  </div>;
}

"use client";
import {useState} from "react";
import useSWR from "swr";
import {api,getErrorMessage} from "@/lib/api";
import toast from "react-hot-toast";
import {useConfirm} from "@/components/ui/ConfirmDialog";
export default function ParentPortalConfigPage(){
 const {data,error,mutate}=useSWR<{receiptMaxKb:number}>("/parent-portal/config"),[value,setValue]=useState<number|null>(null),confirm=useConfirm();
 async function save(e:React.FormEvent){e.preventDefault();if(!data)return;const receiptMaxKb=value??data.receiptMaxKb;if(!(await confirm({title:"Change receipt storage limit?",message:"This affects new proofs only. Existing evidence is retained.",confirmLabel:"Save limit"})))return;try{await api.put("/parent-portal/config",{receiptMaxKb});await mutate();setValue(null);toast.success("Receipt limit saved")}catch(e){toast.error(getErrorMessage(e))}}
 return <div className="space-y-4"><h1 className="text-2xl font-semibold">Parent portal settings</h1>{error?<p>{getErrorMessage(error)}</p>:!data?<p>Loading…</p>:<form onSubmit={save} className="card max-w-xl space-y-3 p-5"><h2 className="font-semibold">Payment proof storage</h2><label className="block text-sm font-medium">Maximum stored receipt size (KB)<input className="input mt-1" type="number" min={5} max={1024} step={1} required value={value??data.receiptMaxKb} onChange={e=>setValue(Number(e.target.value))}/></label><p className="text-sm text-slate-600">Default 20 KB. Images are optimized without aggressively reducing resolution. An image that cannot fit with readable detail is rejected. Larger limits may help complex bank receipts.</p><button className="btn-primary">Review and save</button></form>}</div>
}

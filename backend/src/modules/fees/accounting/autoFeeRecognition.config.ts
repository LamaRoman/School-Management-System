import { assertPostingDate } from "../../accounting/accounting.service";

export type AutoRecognitionConfig = {enabled:boolean;from:string|null};
/** Explicit opt-in and cutoff protect previously closed books during deployment. */
export function autoRecognitionConfig(environment:NodeJS.ProcessEnv=process.env):AutoRecognitionConfig {
  if(environment.AUTO_FEE_RECOGNITION_ENABLED!=="true")return {enabled:false,from:null};
  const from=environment.AUTO_FEE_RECOGNITION_START_BS?.trim();
  if(!from)return {enabled:false,from:null};
  try {assertPostingDate(from);return {enabled:true,from};} catch {return {enabled:false,from:null};}
}
/** A single lightweight sweep each Nepal day, shortly after the date changes. */
export function msUntilNextRecognitionSweep(now=new Date()) {
  const day=86_400_000,offset=345*60_000,minute=10*60_000;
  const local=now.getTime()+offset;
  const next=Math.floor(local/day)*day+minute;
  return (next>local?next:next+day)-local;
}

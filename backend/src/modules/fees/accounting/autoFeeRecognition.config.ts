export type AutoRecognitionConfig = {enabled:boolean};
/** The ordinary workflow is automatic in development and production. The
 * explicit false switch is for isolated tests and emergency operator recovery,
 * not a user-facing setting. No date cutoff is required. */
export function autoRecognitionConfig(environment:NodeJS.ProcessEnv=process.env):AutoRecognitionConfig {
  return {enabled:environment.AUTO_FEE_RECOGNITION_ENABLED!=="false" &&
    (environment.NODE_ENV!=="test" || environment.AUTO_FEE_RECOGNITION_ENABLED==="true")};
}
/** A single lightweight sweep each Nepal day, shortly after the date changes. */
export function msUntilNextRecognitionSweep(now=new Date()) {
  const day=86_400_000,offset=345*60_000,minute=10*60_000;
  const local=now.getTime()+offset;
  const next=Math.floor(local/day)*day+minute;
  return (next>local?next:next+day)-local;
}

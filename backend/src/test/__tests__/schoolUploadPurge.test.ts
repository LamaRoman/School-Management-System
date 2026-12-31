import { DeleteObjectsCommand, ListObjectVersionsCommand, S3Client } from "@aws-sdk/client-s3";
import { purgeSchoolUploads, purgeStudentPhotoObjects } from "../../modules/upload/upload.service";

it("removes object versions and delete markers only under the school's upload prefixes", async () => {
  const environment = jest.replaceProperty(process, "env", {
    ...process.env,
    AWS_S3_BUCKET: "disposable-mock-bucket",
    AWS_ACCESS_KEY_ID: "local-example",
    AWS_SECRET_ACCESS_KEY: "local-example",
  });
  const prefix = "students/school-a/";
  const ownKey = `${prefix}photo.webp`;
  const outsideKey = "students/school-b/photo.webp";
  const versions = new Map([
    [ownKey, [{ VersionId: "previous" }, { VersionId: "null" }]],
    [outsideKey, [{ VersionId: "other" }]],
  ]);
  let marker = true;
  const send = jest.spyOn(S3Client.prototype, "send").mockImplementation(async (command: unknown) => {
    if (command instanceof ListObjectVersionsCommand) {
      const { Prefix = "" } = command.input;
      return {
        Versions: [...versions].filter(([key]) => key.startsWith(Prefix))
          .flatMap(([Key, rows]) => rows.map(row => ({ Key, ...row }))),
        DeleteMarkers: Prefix === prefix && marker ? [{ Key: ownKey, VersionId: "deleted" }] : [],
      };
    }
    if (command instanceof DeleteObjectsCommand) {
      for (const { Key, VersionId } of command.input.Delete?.Objects ?? []) {
        if (Key && VersionId === "deleted") marker = false;
        if (Key) versions.set(Key, (versions.get(Key) ?? []).filter(row => row.VersionId !== VersionId));
      }
      return {};
    }
    throw new Error("Unexpected storage command");
  });
  try {
    await purgeSchoolUploads("school-a", true);
    expect(versions.get(ownKey)).toEqual([]);
    expect(marker).toBe(false);
    expect(versions.get(outsideKey)).toEqual([{ VersionId: "other" }]);
    const listed = send.mock.calls
      .map(([command]) => command as unknown)
      .filter((command): command is ListObjectVersionsCommand => command instanceof ListObjectVersionsCommand)
      .map(command => command.input.Prefix);
    expect([...new Set(listed)]).toEqual(["logos/school-a/", "gallery/school-a/", "announcements/school-a/", prefix]);
  } finally {
    send.mockRestore();
    environment.restore();
  }
});


it("cleans only a student's exact current and historic photo versions, never other students or schools",async()=>{
  const env=jest.replaceProperty(process,"env",{...process.env,AWS_S3_BUCKET:"disposable-mock-bucket",AWS_ACCESS_KEY_ID:"local-example",AWS_SECRET_ACCESS_KEY:"local-example"});
  const keys=new Map([["students/school-a/student-a-old.webp",["old","marker"]],["students/school-a/legacy-upload.webp",["legacy"]],["students/school-a/student-ab-keep.webp",["keep"]],["students/school-b/student-a-old.webp",["keep"]]]);
  const send=jest.spyOn(S3Client.prototype,"send").mockImplementation(async(command:unknown)=>{if(command instanceof ListObjectVersionsCommand)return{Versions:[...keys].filter(([key])=>key.startsWith(command.input.Prefix??"")).flatMap(([Key,items])=>items.map(VersionId=>({Key,VersionId})))};if(command instanceof DeleteObjectsCommand){for(const {Key,VersionId} of command.input.Delete?.Objects??[]){if(Key)keys.set(Key,(keys.get(Key)??[]).filter(x=>x!==VersionId));}return{};}throw Error("Unexpected storage call");});
  try{await purgeStudentPhotoObjects("school-a","student-a",["students/school-a/legacy-upload.webp"]);expect(keys.get("students/school-a/student-a-old.webp")).toEqual([]);expect(keys.get("students/school-a/legacy-upload.webp")).toEqual([]);expect(keys.get("students/school-a/student-ab-keep.webp")).toEqual(["keep"]);expect(keys.get("students/school-b/student-a-old.webp")).toEqual(["keep"]);await expect(purgeStudentPhotoObjects("school-a","student-a",["students/school-b/student-a-old.webp"])).rejects.toThrow("Invalid student media key");}finally{send.mockRestore();env.restore();}
});

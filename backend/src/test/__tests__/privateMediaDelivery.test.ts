import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import request from "supertest";
import sharp from "sharp";
import { app, fixturePrisma as db, cleanDatabase, disconnectDatabase, seedSchoolContext, createTestTeacher, createTestUser, authHeader, loginAs } from "../helpers";
import { ownedMediaKey, privateMediaDataUri, signedOwnedMedia } from "../../modules/upload/upload.service";

const bucket = "synthetic-private-media-test";
const origin = `https://${bucket}.s3.ap-south-1.amazonaws.com/`;
let env: ReturnType<typeof jest.replaceProperty>;
let one: Awaited<ReturnType<typeof seedSchoolContext>>, two: typeof one;
let admin: string, foreign: string, teacher: string, assigned: string, image: Buffer, dataUri: string, photo: string;
let send: jest.SpyInstance;

beforeAll(async () => {
  env = jest.replaceProperty(process, "env", {
    ...process.env, AWS_S3_BUCKET: bucket, AWS_S3_REGION: "ap-south-1",
    AWS_ACCESS_KEY_ID: "synthetic-only-key", AWS_SECRET_ACCESS_KEY: "synthetic-only-secret",
    PUBLIC_MEDIA_BASE_URL: "https://private-media-stage.example.test",
  });
  await cleanDatabase();
  one = await seedSchoolContext({ schoolCode: "PMQA" });
  two = await seedSchoolContext({ schoolCode: "PMQB" });
  admin = authHeader((await loginAs(one.admin.email)).token);
  foreign = authHeader((await loginAs(two.admin.email)).token);
  const t = await createTestTeacher(one.school.id);
  const ta = await createTestTeacher(one.school.id);
  teacher = authHeader((await loginAs((await createTestUser(one.school.id,"TEACHER",{teacherId:t.id})).email)).token);
  assigned = authHeader((await loginAs((await createTestUser(one.school.id,"TEACHER",{teacherId:ta.id})).email)).token);
  await db.teacherAssignment.create({data:{teacherId:ta.id,sectionId:one.section.id,isClassTeacher:true}});
  image = await sharp({ create:{width:12,height:12,channels:3,background:"teal"} }).png().toBuffer();
  dataUri = "data:image/png;base64,"+image.toString("base64");
  photo = origin+`students/${one.school.id}/${one.student.id}-legacy.png`;
  await db.student.update({where:{id:one.student.id},data:{photo}});
  send = jest.spyOn(S3Client.prototype,"send").mockImplementation(async (cmd: unknown) => {
    if (cmd instanceof GetObjectCommand) return {
      Body:{transformToByteArray:async()=>image},ContentLength:image.length,ContentType:"image/png",
    };
    if (cmd instanceof PutObjectCommand || cmd instanceof DeleteObjectCommand) return {};
    throw new Error("Unexpected storage operation");
  });
});
afterAll(async()=>{await cleanDatabase();await disconnectDatabase();send.mockRestore();env.restore()});

it("never decodes URL traversal, signs foreign prefixes or accepts signed refs as canonical", async()=>{
  const key=`students/${one.school.id}/photo.png`;
  expect(ownedMediaKey(origin+key,one.school.id,"students")).toBe(key);
  for(const bad of [
    origin+key+"?X-Amz-Signature=forged",origin+key+"#foo",origin+key+"/extra",
    origin+`students/${two.school.id}/photo.png`,
    origin+`students/${one.school.id}/%2e%2e/photo.png`,
    origin.replace("https://","https://another-host/")+key,
    origin+`logos/${one.school.id}/logo.png`,
  ]){
    expect(ownedMediaKey(bad,one.school.id,"students")).toBeNull();
    expect(await privateMediaDataUri(bad,one.school.id,"students")).toBeNull();
  }
  expect(await signedOwnedMedia(photo,one.school.id,"gallery")).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("only authorized student detail reads private bytes, no raw URL or cache; unchanged edit preserves reference",async()=>{
  const path="/students/"+one.student.id;
  await request(app).get(path).expect(401);
  await request(app).get(path).set("Authorization",foreign).expect(404);
  await request(app).get(path).set("Authorization",teacher).expect(403);
  expect(send).not.toHaveBeenCalled();
  const detail = await request(app).get(path).set("Authorization",assigned).expect(200);
  expect(detail.body.data.photo).toBe(dataUri);
  expect(detail.headers["cache-control"]).toBe("private, no-store");
  expect(detail.text).not.toContain(origin);
  const roster = await request(app).get("/students").set("Authorization",admin).expect(200);
  expect(roster.body.data.find((x:any)=>x.id===one.student.id)).not.toHaveProperty("photo");
  await request(app).put(path).set("Authorization",admin).send({name:"Synthetic renamed"}).expect(200);
  expect((await db.student.findUniqueOrThrow({where:{id:one.student.id}})).photo).toBe(photo);
  await request(app).put(path).set("Authorization",admin).send({name:"Synthetic renamed again",photo}).expect(200);
  expect((await db.student.findUniqueOrThrow({where:{id:one.student.id}})).photo).toBe(photo);
  expect(send.mock.calls.every(([c])=>c instanceof GetObjectCommand)).toBe(true);
});

it("private upload response is safe, stored canonical URL has no signature, scoped deletion refuses foreign keys",async()=>{
  const r = await request(app).post("/students").set("Authorization",admin).send({name:"Synthetic photo",sectionId:one.section.id,photo:dataUri}).expect(201);
  expect(r.body.data.photo).toBe(dataUri);
  expect(r.text).not.toContain(origin);
  const stored=await db.student.findUniqueOrThrow({where:{id:r.body.data.id}});
  expect(stored.photo).toMatch(new RegExp(`^https://${bucket}.*students/${one.school.id}/`));
  expect(new URL(stored.photo!).search).toBe("");
  const put=send.mock.calls.map(([x])=>x).find(x=>x instanceof PutObjectCommand) as PutObjectCommand;
  expect(put.input.CacheControl).toBe("private, no-store");
  // A historical malformed foreign canonical reference must never be fetched or deleted.
  const foreignPhoto=origin+`students/${two.school.id}/foreign.png`;
  await db.student.update({where:{id:r.body.data.id},data:{photo:foreignPhoto}});
  send.mockClear();
  const r2=await request(app).get("/students/"+r.body.data.id).set("Authorization",admin).expect(200);
  expect(r2.body.data.photo).toBeNull();
  await request(app).put("/students/"+r.body.data.id).set("Authorization",admin).send({photo:""}).expect(200);
  expect(send).not.toHaveBeenCalled();
});

it("missing, excessively large, or unsafe-content-type object yields null photo without breaking detail or roster",async()=>{
  const path="/students/"+one.student.id;
  for(const bad of [
    {Body:{transformToByteArray:async()=>image},ContentLength:301*1024,ContentType:"image/png"},
    {Body:{transformToByteArray:async()=>image},ContentLength:image.length,ContentType:"image/svg+xml"},
    {Body:{transformToByteArray:async()=>image},ContentLength:image.length+1,ContentType:"image/png"},
  ]){
    send.mockImplementationOnce(async()=>bad);
    const r=await request(app).get(path).set("Authorization",admin).expect(200);
    expect(r.body.data.photo).toBeNull();
  }
  send.mockRejectedValueOnce(new Error("synthetic missing object"));
  expect((await request(app).get(path).set("Authorization",admin).expect(200)).body.data.photo).toBeNull();
  await request(app).get("/students").set("Authorization",admin).expect(200);
});

it("school and actual report HTML inline the owned logo; missing logo degrades without changing academic results",async()=>{
  const logo=origin+`logos/${one.school.id}/legacy.png`;
  await db.school.update({where:{id:one.school.id},data:{logo}});
  const school=await request(app).get("/school").set("Authorization",admin).expect(200);
  expect(school.body.data.logo).toBe(dataUri);
  expect(school.headers["cache-control"]).toBe("private, no-store");
  await request(app).put("/school").set("Authorization",admin).send({name:"Synthetic school",logo:photo}).expect(400);
  expect((await db.school.findUniqueOrThrow({where:{id:one.school.id}})).logo).toBe(logo);
  const exam=await db.examType.create({data:{name:"First Terminal",academicYearId:one.year.id}});
  const subject=await db.subject.create({data:{name:"Mathematics",fullTheoryMarks:100,gradeId:one.grade.id}});
  await db.mark.create({data:{studentId:one.student.id,examTypeId:exam.id,subjectId:subject.id,academicYearId:one.year.id,theoryMarks:85}});
  const path="/report-card-previews/term/"+one.student.id+"/"+exam.id;
  const first=await request(app).get(path).set("Authorization",admin).expect(200);
  expect(first.body.data.html).toContain(dataUri);
  expect(first.body.data.html).not.toContain(origin);
  send.mockRejectedValueOnce(new Error("synthetic missing logo"));
  const next=await request(app).get(path).set("Authorization",admin).expect(200);
  expect(next.body.data.html).not.toContain(origin);
  expect(next.body.data.html).toContain("Mathematics");
  expect((await db.school.findUniqueOrThrow({where:{id:one.school.id}})).logo).toBe(logo);
});
